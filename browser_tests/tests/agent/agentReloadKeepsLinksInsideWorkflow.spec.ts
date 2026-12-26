import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  GPT_NODE_ID,
  IMAGE_1_NAME,
  IMAGE_2_NAME,
  IMAGE_3_NAME,
  SEED_LINK_ID,
  SOURCE_A_ID,
  SOURCE_AGENT_ID,
  SOURCE_HAND_ID,
  autogrowHandWiredLinkTest as test,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

/**
 * The agent follower reads its document's links back into the live graph only
 * when the workflow it follows is reconfigured in place. Every other
 * configure, and every tab switch, must leave the graph's own links alone:
 * node and link ids are small integers that collide across workflows, so a
 * replay onto the wrong graph silently rewires it.
 *
 * Source: FRONT-2682 and the review of its first fix,
 * https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#pullrequestreview-6473517978
 */

function hostLinkTuple(value: unknown) {
  if (!Array.isArray(value) || typeof value[4] !== 'number')
    throw Error('Missing host input')
  return { source: String(value[1]), slot: value[4] }
}

const SETTLE_TIMEOUT = 30_000

/**
 * Workflow B reuses workflow A's node ids, node types and even its seed link
 * id, but wires the GPT node's first slot from the hand source instead.
 */
function workflowSharingNodeIds(): ComfyWorkflowJSON {
  const source = (id: number, y: number, links: number[]) => ({
    id,
    type: 'TestImageSource',
    pos: [0, y],
    size: [210, 60],
    flags: {},
    order: id,
    mode: 0,
    inputs: [],
    outputs: [{ name: 'IMAGE', type: 'IMAGE', links }],
    properties: {},
    widgets_values: [],
  })
  return {
    last_node_id: SOURCE_AGENT_ID,
    last_link_id: SEED_LINK_ID,
    nodes: [
      source(SOURCE_A_ID, 0, []),
      {
        id: GPT_NODE_ID,
        type: 'OpenAIGPTImageNodeV2',
        pos: [400, 0],
        size: [300, 240],
        flags: {},
        order: GPT_NODE_ID,
        mode: 0,
        inputs: [{ name: IMAGE_1_NAME, type: 'IMAGE', link: SEED_LINK_ID }],
        outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
        properties: {},
        widgets_values: [],
      },
      source(SOURCE_HAND_ID, 200, [SEED_LINK_ID]),
      source(SOURCE_AGENT_ID, 400, []),
    ],
    links: [[SEED_LINK_ID, SOURCE_HAND_ID, 0, GPT_NODE_ID, 0, 'IMAGE']],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  } as unknown as ComfyWorkflowJSON
}

const workflowBInputs = [
  { name: IMAGE_1_NAME, originNodeId: String(SOURCE_HAND_ID) },
  { name: IMAGE_2_NAME, originNodeId: null },
]

const workflowAInputs = [
  { name: IMAGE_1_NAME, originNodeId: String(SOURCE_A_ID) },
  { name: IMAGE_2_NAME, originNodeId: String(SOURCE_HAND_ID) },
  { name: IMAGE_3_NAME, originNodeId: null },
]

/** Origin and target node of each link the active workflow's tracker saved. */
async function savedLinkEnds(page: Page) {
  return page.evaluate(() => {
    const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    const links = workflow?.changeTracker.activeState?.links ?? []
    return links.map((link) =>
      Array.isArray(link)
        ? [Number(link[1]), Number(link[3])]
        : [Number(link.origin_id), Number(link.target_id)],
    )
  })
}

async function openWorkflowB(ctx: AutogrowHandWiredLinkContext) {
  const { page, topbar } = ctx
  const tabsBefore = await topbar.tabs.count()
  await page.evaluate(
    (workflow) => window.app!.loadGraphData(workflow),
    workflowSharingNodeIds(),
  )
  await expect(topbar.tabs).toHaveCount(tabsBefore + 1)
  await expect(
    topbar.getTab(tabsBefore).and(topbar.getActiveTab()),
  ).toBeVisible()
  return tabsBefore
}

test.describe(
  'Agent follower links stay inside the workflow being reloaded',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 120_000 })

    test('keeps the hand-wired autogrow link when the bound workflow reloads in place', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, readImageInputs } = autogrowHandWiredLink
      await page.evaluate(async () => {
        const workflow = (window.app!.extensionManager as WorkspaceStore)
          .workflow.activeWorkflow!
        const saved = (await window.app!.graphToPrompt()).workflow
        await window.app!.loadGraphData(saved, true, true, workflow)
      })

      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(workflowAInputs)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25935#discussion_r5028594458
    for (const { slot, name, expected } of [
      { slot: 0, name: IMAGE_1_NAME, expected: ['4', null] },
      { slot: 1, name: IMAGE_2_NAME, expected: ['1', '4', null] },
    ]) {
      test(`reopening an older file keeps the delivered replacement on ${name}`, async ({
        autogrowHandWiredLink,
      }) => {
        const { page, host, hostSocket, readImageInputs } =
          autogrowHandWiredLink
        const { saved, old } = await page.evaluate(
          async ({ id, input }) => {
            const app = window.app!
            const target = app.graph.getNodeById(id)!
            const index = target.inputs.findIndex((i) => i.name === input)
            return {
              saved: (await app.graphToPrompt()).workflow,
              old: target.getInputLink(index)!.id,
            }
          },
          { id: toNodeId(GPT_NODE_ID), input: IMAGE_2_NAME },
        )
        await expect.poll(() => host.link(old)).toBeDefined()
        const original = hostLinkTuple(host.link(old))
        expect(original.source).toBe(String(SOURCE_HAND_ID))
        hostSocket.send(
          host.apply([
            {
              op: 'disconnect',
              link_id: old,
              to_node: GPT_NODE_ID,
              to_slot: original.slot,
            },
          ]),
        )
        await expect
          .poll(readImageInputs)
          .toEqual([workflowAInputs[0], workflowBInputs[1]])

        // Keep the connect in flight until the older file has been loaded.
        const flush = await page.evaluateHandle(() => {
          const send = WebSocket.prototype.send
          const queue: (() => void)[] = []
          WebSocket.prototype.send = function (data) {
            queue.push(() => send.call(this, data))
          }
          return () => {
            WebSocket.prototype.send = send
            for (const deliver of queue) deliver()
          }
        })
        const fresh = await page.evaluate(
          async ({ saved, name, id, source }) => {
            const app = window.app!
            const target = app.graph.getNodeById(id)!
            const index = target.inputs.findIndex((i) => i.name === name)
            const link = app.graph
              .getNodeById(source)!
              .connect(0, target, index)!
            if (target.getInputLink(index)?.origin_id !== source)
              throw Error('Missing local replacement')
            const workflow = (app.extensionManager as WorkspaceStore).workflow
              .activeWorkflow!
            await app.loadGraphData(saved, true, true, workflow)
            return link.id
          },
          {
            saved,
            name,
            id: toNodeId(GPT_NODE_ID),
            source: toNodeId(SOURCE_AGENT_ID),
          },
        )
        expect(host.link(fresh)).toBeUndefined()
        await flush.evaluate((deliver) => deliver())
        await expect
          .poll(() => host.link(fresh))
          .toEqual([
            fresh,
            String(SOURCE_AGENT_ID),
            0,
            String(GPT_NODE_ID),
            slot,
            'IMAGE',
          ])
        await expect
          .poll(async () =>
            (await readImageInputs()).map((i) => i.originNodeId),
          )
          .toEqual(expected)
        expect(host.link(old)).toBeUndefined()
      })
    }

    test('an in-place reload right after a hand-wired connect keeps that link', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, host, readImageInputs } = autogrowHandWiredLink
      const linkId = await page.evaluate(
        async ({ sourceId, targetId }) => {
          const app = window.app!
          const graph = app.graph
          const target = graph.getNodeById(targetId)!
          const spare = target.inputs.findIndex(
            (input, index) =>
              input.name.startsWith('model.images.') &&
              !target.isInputConnected(index),
          )
          const link = graph.getNodeById(sourceId)!.connect(0, target, spare)
          const workflow = (app.extensionManager as WorkspaceStore).workflow
            .activeWorkflow!
          await app.loadGraphData(
            graph.serialize() as unknown as ComfyWorkflowJSON,
            true,
            true,
            workflow,
          )
          return link!.id
        },
        {
          sourceId: toNodeId(SOURCE_AGENT_ID),
          targetId: toNodeId(GPT_NODE_ID),
        },
      )

      const expected = [
        ...workflowAInputs.slice(0, 2),
        { name: IMAGE_3_NAME, originNodeId: String(SOURCE_AGENT_ID) },
        { name: 'model.images.image_4', originNodeId: null },
      ]
      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(expected)
      await expect
        .poll(() => host.link(linkId), { timeout: SETTLE_TIMEOUT })
        .toBeDefined()
      expect(await readImageInputs()).toEqual(expected)
    })

    test('opening another workflow with the same node ids keeps its own links', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, readImageInputs } = autogrowHandWiredLink
      await openWorkflowB(autogrowHandWiredLink)

      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(workflowBInputs)
      expect(await savedLinkEnds(page)).toEqual([[SOURCE_HAND_ID, GPT_NODE_ID]])
    })

    test('opening a copy of the bound workflow keeps the links of the copy', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, topbar, readImageInputs } = autogrowHandWiredLink
      const graphId = await page.evaluate(() => window.app!.graph.id)
      const tabsBefore = await topbar.tabs.count()
      await page.evaluate((workflow) => window.app!.loadGraphData(workflow), {
        ...workflowSharingNodeIds(),
        id: graphId,
      })
      await expect(topbar.tabs).toHaveCount(tabsBefore + 1)

      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(workflowBInputs)
      expect(await savedLinkEnds(page)).toEqual([[SOURCE_HAND_ID, GPT_NODE_ID]])
    })

    test('switching back to another workflow keeps its own links', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, topbar, readImageInputs } = autogrowHandWiredLink
      const tabB = await openWorkflowB(autogrowHandWiredLink)
      // Reload B in place from its own JSON, so this case measures only the
      // tab switch rather than whatever opening B did. B is not the bound
      // workflow, so this reload reads no follower links.
      await page.evaluate(async (workflow) => {
        const active = (window.app!.extensionManager as WorkspaceStore).workflow
          .activeWorkflow!
        await window.app!.loadGraphData(workflow, true, true, active)
      }, workflowSharingNodeIds())
      await expect.poll(readImageInputs).toEqual(workflowBInputs)

      await topbar.getTab(0).click()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(workflowAInputs)

      await topbar.getTab(tabB).click()
      await expect(topbar.getTab(tabB).and(topbar.getActiveTab())).toBeVisible()
      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(workflowBInputs)
    })

    test('undoing a hand-wired connect that reached the document stays undone', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, host, readImageInputs } = autogrowHandWiredLink
      await page.evaluate(() =>
        (
          window.app!.extensionManager as WorkspaceStore
        ).workflow.activeWorkflow!.changeTracker.captureCanvasState(),
      )
      const linkId = await page.evaluate(
        ({ sourceId, targetId }) => {
          const graph = window.app!.graph
          const target = graph.getNodeById(targetId)!
          const spare = target.inputs.findIndex(
            (input, index) =>
              input.name.startsWith('model.images.') &&
              !target.isInputConnected(index),
          )
          const link = graph.getNodeById(sourceId)!.connect(0, target, spare)
          ;(
            window.app!.extensionManager as WorkspaceStore
          ).workflow.activeWorkflow!.changeTracker.captureCanvasState()
          return link!.id
        },
        {
          sourceId: toNodeId(SOURCE_AGENT_ID),
          targetId: toNodeId(GPT_NODE_ID),
        },
      )
      await expect
        .poll(() => host.link(linkId), { timeout: SETTLE_TIMEOUT })
        .toBeDefined()

      await page.evaluate(() =>
        (
          window.app!.extensionManager as WorkspaceStore
        ).workflow.activeWorkflow!.changeTracker.undo(),
      )

      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(workflowAInputs)
      await expect
        .poll(() => host.link(linkId), { timeout: SETTLE_TIMEOUT })
        .toBeUndefined()
    })
  },
)
