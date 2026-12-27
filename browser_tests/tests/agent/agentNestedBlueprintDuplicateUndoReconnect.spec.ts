import type {
  ExportedSubgraph,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import {
  agentHumanAddBlueprint,
  agentNestedSubgraphDefinition,
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'
import { TestIds } from '@e2e/fixtures/selectors'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const CASE = 'agent-rec-text-only-answer'

interface NestedBlueprint {
  name: string
  node: ISerialisedNode
  subgraphs: ExportedSubgraph[]
}

const hostNode = (
  type: string,
  proxyWidgets: string[][],
  widgetsValues: string[],
): ISerialisedNode => ({
  id: 2,
  type,
  title: 'nested blueprint',
  pos: [0, 0],
  size: [300, 120],
  flags: {},
  order: 0,
  mode: 0,
  inputs: [],
  outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: null }],
  properties: { proxyWidgets },
  widgets_values: widgetsValues,
})

function plainNested(): NestedBlueprint {
  const { definitions, ...outer } = agentNestedSubgraphDefinition()
  return {
    name: 'a nested blueprint',
    node: hostNode(outer.id, [], []),
    subgraphs: [outer, ...(definitions?.subgraphs ?? [])],
  }
}

function promotedNested(): NestedBlueprint {
  const { definitions, ...outer } = agentNestedSubgraphDefinition()
  const { definitions: { subgraphs: [promotedInner] = [] } = {} } =
    agentHumanAddBlueprint(true)
  const inner = structuredClone(promotedInner) as unknown as ExportedSubgraph
  inner.id = definitions!.subgraphs![0].id
  const outerNodes = (outer.nodes ?? []).map((node) => ({
    ...node,
    properties: { proxyWidgets: [['1', 'text']] },
    widgets_values: ['an inner promoted prompt'],
  }))
  return {
    name: 'a nested blueprint with a promoted widget',
    node: hostNode(outer.id, [['1', 'text']], ['an outer promoted prompt']),
    subgraphs: [{ ...outer, nodes: outerNodes }, inner],
  }
}
const SAMPLER_ID = 3

function withoutBoundaryOutputWires(
  definition: ExportedSubgraph,
): ExportedSubgraph {
  const stripped = structuredClone(definition)
  stripped.links = (stripped.links ?? []).filter(
    (link) => String(link.target_id) !== '-20',
  )
  stripped.outputs = (stripped.outputs ?? []).map((output) => ({
    ...output,
    linkIds: [],
  }))
  return stripped
}

function hostDefinitions(workflow: {
  definitions?: { subgraphs?: unknown[] }
}): ExportedSubgraph[] {
  return (workflow.definitions?.subgraphs ?? []) as ExportedSubgraph[]
}

interface DefinitionLinks {
  name: string
  links: [string, number, string, number][]
  outputLinkIds: (number | string)[][]
}

interface NestedState {
  rootTypes: string[]
  samplerNegativeFrom: string | null
  definitions: DefinitionLinks[]
}

function nestedState(page: Page, rootNodeIds: string[]): Promise<NestedState> {
  return page.evaluate((ids) => {
    const root = window.app!.rootGraph
    const sampler = root.nodes.find((n) => String(n.id) === '3')
    const negative = sampler?.inputs.find((i) => i.name === 'negative')?.link
    const negativeFrom =
      negative == null ? null : String(root.links.get(negative)?.origin_id)
    const definitions: {
      name: string
      links: [string, number, string, number][]
      outputLinkIds: (number | string)[][]
    }[] = []
    const visit = (node: unknown) => {
      const subgraph = (node as { subgraph?: unknown }).subgraph as
        | {
            name: string
            nodes: unknown[]
            links: Map<
              number,
              {
                origin_id: number | string
                origin_slot: number
                target_id: number | string
                target_slot: number
              }
            >
            outputs: { linkIds: (number | string)[] }[]
          }
        | undefined
      if (!subgraph) return
      definitions.push({
        name: subgraph.name,
        links: [...subgraph.links.values()].map((l) => [
          String(l.origin_id),
          l.origin_slot,
          String(l.target_id),
          l.target_slot,
        ]),
        outputLinkIds: subgraph.outputs.map((o) => [...o.linkIds]),
      })
      for (const inner of subgraph.nodes) visit(inner)
    }
    for (const id of ids) visit(root.nodes.find((n) => String(n.id) === id))
    return {
      rootTypes: root.nodes.map((n) => n.type).sort(),
      samplerNegativeFrom: negativeFrom,
      definitions,
    }
  }, rootNodeIds)
}

test.describe(
  'Duplicating and undoing a nested blueprint across a reconnect',
  { tag: ['@cloud', '@agent', '@canvas', '@subgraph', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })
    test.describe.configure({ timeout: 240_000 })

    for (const blueprint of [plainNested(), promotedNested()])
      test(`${blueprint.name}: keeps every link of the original after the duplicate is undone and the socket reconnects`, async ({
        agentConversation,
        page,
      }) => {
        const notSentMark = page
          .getByTestId(TestIds.topbar.workflowTabStatus)
          .and(page.getByLabel(enMessages.g.agentEditNotSent, { exact: true }))

        await test.step('replay the recorded turn', () =>
          agentConversation.runTurns())

        const originalId =
          await test.step('add the nested blueprint and wire it', async () => {
            const id = await page.evaluate(
              ([bp, sampler]) => {
                const results = window.app!.canvas._deserializeItems(
                  { nodes: [bp.node], subgraphs: bp.subgraphs },
                  { position: [200, 900] },
                )
                const node = results?.nodes.values().next().value
                if (!node)
                  throw new Error('the blueprint paste produced no node')
                const target = window.app!.rootGraph.nodes.find(
                  (n) => String(n.id) === String(sampler),
                )!
                const negative = target.inputs.findIndex(
                  (i) => i.name === 'negative',
                )
                node.connect(0, target, negative)
                const workflow = (
                  window.app!.extensionManager as WorkspaceStore
                ).workflow.activeWorkflow!
                workflow.changeTracker.checkState()
                return String(node.id)
              },
              [blueprint, SAMPLER_ID] as const,
            )
            await agentConversation.fitCanvasToGraph()
            await expect(
              agentConversation.vueNodes.getNodeLocator(id),
            ).toBeVisible()
            return id
          })

        const original = await nestedState(page, [originalId])
        expect(original.samplerNegativeFrom).toBe(originalId)
        expect(original.definitions).toHaveLength(2)
        expect(
          original.definitions.map((definition) => ({
            boundaryOutputLinks: definition.links.filter(
              (link) => link[2] === '-20',
            ).length,
            outputLinkCounts: definition.outputLinkIds.map((ids) => ids.length),
          })),
        ).toEqual([
          { boundaryOutputLinks: 1, outputLinkCounts: [1] },
          { boundaryOutputLinks: 1, outputLinkCounts: [1] },
        ])
        await expect
          .poll(() => agentConversation.hostNodeIds(), { timeout: 15_000 })
          .toContain(originalId)
        await expect
          .poll(
            () =>
              agentConversation
                .humanOpOutcomes()
                .filter((o) => o.outcome !== 'applied').length,
          )
          .toBe(0)
        const hostBefore = agentConversation.hostProjection()

        const duplicateId =
          await test.step('duplicate the nested blueprint with copy and paste', async () => {
            const before = await page.evaluate(() =>
              window.app!.rootGraph.nodes.map((n) => String(n.id)),
            )
            await agentConversation.vueNodes.selectNode(originalId)
            await page.keyboard.press('ControlOrMeta+c')
            const box = (await page.locator('#graph-canvas').boundingBox())!
            await page.mouse.move(
              box.x + box.width - 120,
              box.y + box.height - 120,
            )
            await page.keyboard.press('ControlOrMeta+v')
            await expect
              .poll(() =>
                page.evaluate(() => window.app!.rootGraph.nodes.length),
              )
              .toBe(before.length + 1)
            const after = await page.evaluate(() =>
              window.app!.rootGraph.nodes.map((n) => String(n.id)),
            )
            const id = after.find((candidate) => !before.includes(candidate))!
            const copy = await nestedState(page, [id])
            expect(copy.definitions).toHaveLength(2)
            expect(copy.definitions.map((d) => d.links.length)).toEqual(
              original.definitions.map((d) => d.links.length),
            )
            await expect
              .poll(() => agentConversation.hostNodeIds(), { timeout: 15_000 })
              .toContain(id)
            return id
          })

        await test.step('undo the duplicate', async () => {
          await agentConversation.vueNodes.selectNode(originalId)
          await page.keyboard.press('ControlOrMeta+z')
          await expect
            .poll(() =>
              page.evaluate(
                (id) =>
                  !window.app!.rootGraph.nodes.some((n) => String(n.id) === id),
                duplicateId,
              ),
            )
            .toBe(true)
          await expect
            .poll(() => agentConversation.hostNodeIds(), { timeout: 15_000 })
            .not.toContain(duplicateId)
          await expect
            .poll(() => nestedState(page, [originalId]))
            .toEqual(original)
          await expect(notSentMark).toHaveCount(0)
        })

        const opsBeforeReconnect = agentConversation.humanOps().length

        const originalDefinitionIds = new Set(
          hostDefinitions(hostBefore).map((d) => d.id),
        )
        const copyDefinitions = hostDefinitions(
          agentConversation.hostProjection(),
        ).filter((d) => !originalDefinitionIds.has(d.id))
        expect(copyDefinitions).toHaveLength(2)
        const copyIds = copyDefinitions.map((d) => d.id)
        const registered = await page.evaluate(() => [
          ...window.app!.rootGraph.subgraphs.keys(),
        ])
        expect(registered.filter((id) => copyIds.includes(id))).toEqual([])

        await test.step('a genuine reconnect resubscribes the tab', () =>
          agentConversation.reconnectAgentSocket(() =>
            copyDefinitions
              .map(withoutBoundaryOutputWires)
              .forEach((definition) =>
                agentConversation.seedDefinitionUnsent(definition),
              ),
          ))

        await test.step('the original keeps every interior, boundary and root link', async () => {
          agentConversation.pushHostOps([
            {
              op: 'set_widget',
              node_id: 6,
              widget: 'text',
              value: 'after the reconnect',
            },
          ])
          await expect
            .poll(() =>
              page.evaluate(
                () =>
                  window
                    .app!.rootGraph.nodes.find((n) => String(n.id) === '6')
                    ?.widgets?.find((w) => w.name === 'text')?.value,
              ),
            )
            .toBe('after the reconnect')
          expect(await nestedState(page, [originalId])).toEqual(original)
          await expect(notSentMark).toHaveCount(0)
          const later = agentConversation.humanOps().slice(opsBeforeReconnect)
          expect(
            later.filter((op) => /disconnect|delete_link|remove/.test(op)),
          ).toEqual([])
          const hostAfter = agentConversation.hostProjection()
          const byId = (workflow: typeof hostBefore) =>
            new Map(hostDefinitions(workflow).map((d) => [d.id, d]))
          const after = byId(hostAfter)
          expect([...originalDefinitionIds].map((id) => after.get(id))).toEqual(
            [...originalDefinitionIds].map((id) => byId(hostBefore).get(id)),
          )
          expect(copyIds.filter((id) => !after.has(id))).toEqual([])
          expect(hostAfter.links).toEqual(hostBefore.links)
        })
      })
  },
)
