import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)

function documentDefinitions(host: HostDoc) {
  return zComfyWorkflow.parse(host.projection()).definitions?.subgraphs ?? []
}

function documentInteriorIds(host: HostDoc): string[] {
  return documentDefinitions(host).flatMap((definition) =>
    definition.nodes.map(({ id }) => String(id)),
  )
}

function documentLinksOf(host: HostDoc, nodeId: string): number[] {
  return documentDefinitions(host).flatMap((definition) =>
    (definition.links ?? [])
      .filter(
        (link) =>
          String(link.origin_id) === nodeId ||
          String(link.target_id) === nodeId,
      )
      .map((link) => link.id),
  )
}

function documentSampler(host: HostDoc) {
  const [definition] = documentDefinitions(host)
  const sampler = definition.nodes.find((node) => node.type === 'KSampler')
  if (!sampler) throw new Error('Missing sampler definition')
  return { definition, sampler }
}

function peerSamplerAdd(
  sampler: ReturnType<typeof documentSampler>['sampler'],
  id: number,
  pos: [number, number],
) {
  return {
    op: 'add_node' as const,
    path: [HOST_ID],
    node_id: id,
    class_type: 'KSampler',
    pos,
    node: {
      ...sampler,
      id,
      pos,
      inputs: sampler.inputs?.map((input) => ({ ...input, link: null })),
      outputs: sampler.outputs?.map((output) => ({ ...output, links: [] })),
    },
  }
}

async function openBoundWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  hostSocket: AgentFollowerHostSocket,
): Promise<void> {
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '25187000-0000-4000-8000-000000000002',
        thread_id: '25187000-0000-4000-8000-000000000003',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, subgraphWorkflow)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Edit inside the subgraph')
  await hostSocket.waitForSubscribe()
  await expect(new VueNodeHelpers(page).getNodeLocator(HOST_ID)).toBeVisible()
}

test.describe(
  'Agent subgraph-interior node delete',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('a new document ID cannot edit or delete the remapped sampler', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      await openBoundWorkflow(page, agentFlagEnabled, socket)
      const nodes = new VueNodeHelpers(page)
      await nodes.enterSubgraph(HOST_ID)
      const id = await nodes.getNodeIdByTitle('KSampler')
      expect(id).not.toBe(HOST_ID)
      await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      const original = nodes.getNodeLocator(id)
      const steps = original.getByRole('spinbutton', {
        name: 'steps',
        exact: true,
      })
      const initial = String(AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS)
      await expect(steps).toHaveValue(initial)

      const source = documentDefinitions(host)
        .flatMap(({ nodes }) => nodes)
        .find((node) => node.type === 'KSampler')
      if (!source) throw new Error('Missing sampler definition')
      socket.send(
        host.apply([
          {
            op: 'add_node',
            path: [HOST_ID],
            node_id: id,
            class_type: source.type,
            pos: [100, 100],
            node: {
              ...source,
              id: Number(id),
              pos: [100, 100],
              inputs: source.inputs?.map((input) => ({ ...input, link: null })),
              outputs: source.outputs?.map((output) => ({
                ...output,
                links: [],
              })),
            },
          },
        ]),
      )
      socket.send(
        host.apply([
          {
            op: 'set_widget',
            node_id: id,
            widget: 'steps',
            value: 42,
            path: [HOST_ID, id],
            inner_widget: 'steps',
          },
        ]),
      )
      socket.send(
        host.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: id,
            removed_links: [],
          },
        ]),
      )
      socket.send(
        host.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: INTERIOR_ID,
            removed_links: documentLinksOf(host, INTERIOR_ID),
          },
        ]),
      )
      await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      await expect(original).toBeVisible()
      await expect(steps).toHaveValue(initial)
    })

    test('a node deleted inside the sole host reaches the shared document', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)

      expect(documentInteriorIds(host)).toContain(INTERIOR_ID)

      await test.step('open the bound workflow', () =>
        openBoundWorkflow(page, agentFlagEnabled, hostSocket))

      await test.step('the user deletes a node inside the subgraph', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
        await nodes.deleteNode(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      })

      await test.step('the delete is sent routed through the host', async () => {
        await expect
          .poll(() =>
            hostSocket
              .heldClientOps()
              .filter(({ op }) => op === 'delete_node')
              .map((op) => ({
                node_id: 'node_id' in op ? String(op.node_id) : null,
                path: 'path' in op ? op.path : undefined,
              })),
          )
          .toEqual([{ node_id: INTERIOR_ID, path: [HOST_ID] }])
      })

      await test.step('the document accepts it and drops the node', async () => {
        while (hostSocket.heldClientOps().length > 0)
          hostSocket.releaseHeldClientOps()
        expect(
          hostSocket
            .humanOpOutcomes()
            .filter(({ outcome }) => outcome === 'rejected'),
        ).toEqual([])
        expect(documentInteriorIds(host)).not.toContain(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25187#discussion_r4852996815
    test('a node another tab deletes inside the subgraph leaves this canvas', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)

      await test.step('open the bound workflow inside the subgraph', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, hostSocket)
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('another tab deletes the interior node', () => {
        hostSocket.send(
          host.apply([
            {
              op: 'delete_node',
              path: [HOST_ID],
              node_id: INTERIOR_ID,
              removed_links: documentLinksOf(host, INTERIOR_ID),
            },
          ]),
        )
        expect(documentInteriorIds(host)).not.toContain(INTERIOR_ID)
      })

      await test.step('this canvas drops the node too', async () => {
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25693#discussion_r4967268180
    test('a node whose setup fails once is rebuilt once, set up and linked when the edit is retried', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)
      const peerAdd = (type: string, id: number, pos: [number, number]) => {
        const source = documentDefinitions(host)
          .flatMap((definition) => definition.nodes)
          .find((candidate) => candidate.type === type)
        if (!source) throw new Error(`Missing ${type} definition`)
        return {
          op: 'add_node' as const,
          path: [HOST_ID],
          node_id: id,
          class_type: type,
          pos,
          node: {
            ...source,
            id,
            pos,
            inputs: source.inputs?.map((input) => ({ ...input, link: null })),
            outputs: source.outputs?.map((output) => ({
              ...output,
              links: [],
            })),
          },
        }
      }

      await test.step('open the bound workflow inside the subgraph', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, hostSocket)
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('an extension fails the next sampler setup once', () =>
        page.evaluate(() => {
          const proto =
            window.LiteGraph!.registered_node_types['KSampler'].prototype
          const original = proto.onConfigure
          let failNext = true
          proto.onConfigure = function (...args) {
            if (String(this.id) !== '61') return original?.apply(this, args)
            if (failNext) {
              failNext = false
              throw new Error('extension not ready')
            }
            const result = original?.apply(this, args)
            this.title = 'Sampler ready'
            return result
          }
        }))

      await test.step('another tab adds a prompt and a sampler', () => {
        hostSocket.send(
          host.apply([
            peerAdd('CLIPTextEncode', 60, [100, 600]),
            peerAdd('KSampler', 61, [500, 600]),
          ]),
        )
      })

      await test.step('another tab links them, retrying the failed edit', () => {
        hostSocket.send(
          host.apply([
            {
              op: 'connect',
              path: [HOST_ID],
              link_id: 60,
              from_node: 60,
              from_slot: 0,
              to_node: 61,
              to_slot: 1,
              link_type: 'CONDITIONING',
            },
          ]),
        )
      })

      await test.step('one sampler is set up and linked to the prompt', async () => {
        const sampler = nodes.getNodeLocator('61')
        await expect(sampler).toBeVisible()
        await expect(sampler).toContainText('Sampler ready')
        await expect(
          page.getByText('Sampler ready', { exact: true }),
        ).toHaveCount(1)
        await expect
          .poll(() =>
            page.evaluate(() => {
              const graph = window.app!.canvas.graph
              const samplers = graph?.nodes.filter(
                (node) => String(node.id) === '61',
              )
              const input = samplers?.[0]?.inputs.find(
                (i) => i.name === 'positive',
              )
              const link =
                input?.link == null ? undefined : graph?.links.get(input.link)
              return {
                samplers: samplers?.length,
                origin: link ? String(link.origin_id) : null,
              }
            }),
          )
          .toEqual({ samplers: 1, origin: '60' })
      })

      await test.step('the failed setup sends no delete to other tabs', () => {
        expect(
          hostSocket.heldClientOps().filter(({ op }) => op === 'delete_node'),
        ).toEqual([])
        expect(documentInteriorIds(host)).toEqual(
          expect.arrayContaining(['60', '61']),
        )
      })
    })

    test('a node and link another tab adds inside the subgraph appear on this canvas', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)
      const interiorTemplate = (type: string) => {
        const node = documentDefinitions(host)
          .flatMap((definition) => definition.nodes)
          .find((candidate) => candidate.type === type)
        if (!node) throw new Error(`Missing ${type} definition`)
        return node
      }
      const peerAdd = (type: string, id: number, pos: [number, number]) => {
        const source = interiorTemplate(type)
        return {
          op: 'add_node' as const,
          path: [HOST_ID],
          node_id: id,
          class_type: type,
          pos,
          node: {
            ...source,
            id,
            pos,
            inputs: source.inputs?.map((input) => ({ ...input, link: null })),
            outputs: source.outputs?.map((output) => ({
              ...output,
              links: [],
            })),
          },
        }
      }

      await test.step('open the bound workflow inside the subgraph', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, hostSocket)
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('another tab adds a prompt and a sampler and links them', () => {
        hostSocket.send(
          host.apply([
            peerAdd('CLIPTextEncode', 50, [100, 600]),
            peerAdd('KSampler', 51, [500, 600]),
          ]),
        )
        hostSocket.send(
          host.apply([
            {
              op: 'connect',
              path: [HOST_ID],
              link_id: 50,
              from_node: 50,
              from_slot: 0,
              to_node: 51,
              to_slot: 1,
              link_type: 'CONDITIONING',
            },
          ]),
        )
      })

      await test.step('this canvas shows both nodes and the link', async () => {
        await expect(nodes.getNodeLocator('50')).toBeVisible()
        await expect(nodes.getNodeLocator('51')).toBeVisible()
        await expect
          .poll(() =>
            page.evaluate(() => {
              const graph = window.app!.canvas.graph
              const sampler = graph?.nodes.find(
                (node) => String(node.id) === '51',
              )
              const input = sampler?.inputs.find((i) => i.name === 'positive')
              const link =
                input?.link == null ? undefined : graph?.links.get(input.link)
              return link ? String(link.origin_id) : null
            }),
          )
          .toBe('50')
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25897#pullrequestreview-6494019798
    test('a retried peer edit keeps the prompt this tab connected since and feeds the new sampler its seed', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)
      const { definition, sampler } = documentSampler(host)
      const slotOf = (name: string) =>
        sampler.inputs?.findIndex((input) => input.name === name) ?? -1
      const samplerFeeds = () =>
        page.evaluate(() => {
          const graph = window.app!.canvas.graph!
          const subgraph = graph.rootGraph.subgraphs.get(graph.id)!
          const origin = (added: boolean, name: string) => {
            const node = graph.nodes.find(
              (n) => n.type === 'KSampler' && (String(n.id) === '61') === added,
            )
            const input = node?.inputs.find((i) => i.name === name)
            const link =
              input?.link == null ? undefined : graph.links.get(input.link)
            if (!link) return null
            return link.origin_id === subgraph.inputNode.id
              ? `input ${subgraph.inputs[link.origin_slot]?.name}`
              : String(link.origin_id)
          }
          return {
            positive: origin(false, 'positive'),
            seed: origin(true, 'seed'),
          }
        })

      await test.step('open the bound workflow inside the subgraph', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, hostSocket)
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('an extension fails sampler setup until it is ready', () =>
        page.evaluate(() => {
          document.body.dataset.samplerSetup = 'failing'
          const proto =
            window.LiteGraph!.registered_node_types['KSampler'].prototype
          const original = proto.onConfigure
          proto.onConfigure = function (...args) {
            if (document.body.dataset.samplerSetup === 'failing')
              throw new Error('extension not ready')
            return original?.apply(this, args)
          }
        }))

      await test.step('another tab adds a sampler', async () => {
        hostSocket.send(host.apply([peerSamplerAdd(sampler, 61, [500, 600])]))
        await hostSocket.waitForDelivery()
      })

      await test.step('in one edit, another tab feeds the new sampler its seed and connects the prompt to the first sampler', async () => {
        const { update } = host.coalesce(() => {
          host.apply([
            {
              op: 'connect',
              path: [HOST_ID],
              link_id: 70,
              from_node: Number(INTERIOR_ID),
              from_slot: 0,
              to_node: sampler.id,
              to_slot: slotOf('positive'),
              link_type: 'CONDITIONING',
            },
          ])
          host.setInteriorLink(definition.id, {
            id: 71,
            origin_id: -10,
            origin_slot: (definition.inputs ?? []).findIndex(
              (i) => i.name === 'seed',
            ),
            target_id: 61,
            target_slot: slotOf('seed'),
            type: 'INT',
          })
        })
        hostSocket.send(update)
        await hostSocket.waitForDelivery()
        await expect.poll(samplerFeeds).toEqual({
          positive: INTERIOR_ID,
          seed: null,
        })
      })

      const local =
        await test.step('this tab connects a new prompt to the first sampler', async () => {
          const id = await page.evaluate(() => {
            const graph = window.app!.canvas.graph!
            const prompt = window.LiteGraph!.createNode('CLIPTextEncode')!
            prompt.pos = [100, 900]
            graph.add(prompt)
            const target = graph.nodes.find(
              (n) => n.type === 'KSampler' && String(n.id) !== '61',
            )!
            prompt.connect(
              0,
              target,
              target.inputs.findIndex((i) => i.name === 'positive'),
            )
            return String(prompt.id)
          })
          await expect(nodes.getNodeLocator(id)).toBeVisible()
          await expect.poll(samplerFeeds).toEqual({ positive: id, seed: null })
          return id
        })

      await test.step('the extension is ready and another tab edits again, retrying the failed edit', async () => {
        await page.evaluate(() => {
          document.body.dataset.samplerSetup = 'ready'
        })
        hostSocket.send(
          host.apply([
            {
              op: 'set_widget',
              node_id: sampler.id,
              widget: 'steps',
              value: 42,
              path: [HOST_ID, sampler.id],
              inner_widget: 'steps',
            },
          ]),
        )
        await hostSocket.waitForDelivery()
      })

      await test.step("the new sampler is fed its seed and the first sampler keeps this tab's prompt", async () => {
        await expect(nodes.getNodeLocator('61')).toBeVisible()
        await expect
          .poll(samplerFeeds)
          .toEqual({ positive: local, seed: 'input seed' })
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25897#discussion_r5045234213
    test('a peer seed feed whose connection fails once is connected once by the next edit', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)
      const { definition, sampler } = documentSampler(host)
      const seedSlot = sampler.inputs?.findIndex((i) => i.name === 'seed') ?? -1
      const newSamplerSeed = () =>
        page.evaluate(() => {
          const graph = window.app!.canvas.graph!
          const subgraph = graph.rootGraph.subgraphs.get(graph.id)!
          const input = graph.nodes
            .find((n) => String(n.id) === '61')
            ?.inputs.find((i) => i.name === 'seed')
          const link =
            input?.link == null ? undefined : graph.links.get(input.link)
          return {
            feed: !link
              ? null
              : link.origin_id === subgraph.inputNode.id
                ? `input ${subgraph.inputs[link.origin_slot]?.name}`
                : String(link.origin_id),
            connectAttempts: Number(document.body.dataset.seedConnects ?? 0),
            links: graph.links.size,
          }
        })
      const editSteps = async (value: number) => {
        hostSocket.send(
          host.apply([
            {
              op: 'set_widget',
              node_id: sampler.id,
              widget: 'steps',
              value,
              path: [HOST_ID, sampler.id],
              inner_widget: 'steps',
            },
          ]),
        )
        await hostSocket.waitForDelivery()
      }

      await test.step('open the bound workflow inside the subgraph', async () => {
        await openBoundWorkflow(page, agentFlagEnabled, hostSocket)
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('another tab adds a sampler', async () => {
        hostSocket.send(host.apply([peerSamplerAdd(sampler, 61, [500, 600])]))
        await hostSocket.waitForDelivery()
        await expect(nodes.getNodeLocator('61')).toBeVisible()
      })

      await test.step('another tab feeds it the seed while its copies of the subgraph disagree', async () => {
        hostSocket.send(
          host.setDefinitionField(definition.id, 'definitions', {
            subgraphs: [
              {
                id: definition.id,
                inputs: [{ id: 'other', name: 'other', type: 'STRING' }],
              },
            ],
          }),
        )
        await hostSocket.waitForDelivery()
        hostSocket.send(
          host.setInteriorLink(definition.id, {
            id: 71,
            origin_id: -10,
            origin_slot: (definition.inputs ?? []).findIndex(
              (i) => i.name === 'seed',
            ),
            target_id: 61,
            target_slot: seedSlot,
            type: 'INT',
          }),
        )
        await hostSocket.waitForDelivery()
        await expect
          .poll(newSamplerSeed)
          .toMatchObject({ feed: null, connectAttempts: 0 })
      })

      await test.step('an extension fails the next connection into the new sampler', () =>
        page.evaluate(() => {
          const node = window.app!.canvas.graph!.nodes.find(
            (n) => String(n.id) === '61',
          )!
          node.onConnectInput = () => {
            const attempts = Number(document.body.dataset.seedConnects ?? 0) + 1
            document.body.dataset.seedConnects = String(attempts)
            if (attempts === 1) throw new Error('extension not ready')
            return true
          }
        }))

      await test.step('another tab corrects only the subgraph declarations', async () => {
        hostSocket.send(
          host.setDefinitionField(definition.id, 'definitions', undefined),
        )
        await hostSocket.waitForDelivery()
        await expect
          .poll(newSamplerSeed)
          .toMatchObject({ feed: null, connectAttempts: 1 })
      })

      const connected =
        await test.step('another tab edits again, retrying the failed edit', async () => {
          await editSteps(42)
          await expect
            .poll(newSamplerSeed)
            .toMatchObject({ feed: 'input seed', connectAttempts: 2 })
          return newSamplerSeed()
        })

      await test.step('a further edit keeps exactly one seed link', async () => {
        await editSteps(43)
        await expect(nodes.getNodeLocator('61')).toBeVisible()
        expect(await newSamplerSeed()).toEqual(connected)
      })
    })
  },
)
