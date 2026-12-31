import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  GPT_NODE_ID,
  IMAGE_1_NAME,
  SEED_LINK_ID,
  SOURCE_A_ID,
  SOURCE_AGENT_ID,
  autogrowHandWiredLinkTest as test,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

/**
 * Reload link repair is additive. An in-place reload whose input holds a
 * connection the document has never seen keeps that connection, while one
 * whose input holds a link the document has since deleted is repaired to the
 * document's link rather than reviving the deleted one.
 */

const SETTLE_TIMEOUT = 30_000
const LIVE_ONLY_LINK_ID = 9200
const PEER_REPLACEMENT_LINK_ID = 9201

async function reloadInPlace(page: Page, workflow: ComfyWorkflowJSON) {
  const version = await page.evaluate(() => window.app!.graph._version)
  await page.evaluate(async (workflow) => {
    const app = window.app!
    const active = (app.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    if (!active) throw new Error('no active workflow to reload')
    await app.loadGraphData(workflow, true, true, active)
  }, workflow)
  await page.waitForFunction(
    ({ id, version }) => {
      const graph = window.app!.graph
      return graph.getNodeById(id) !== null && graph._version !== version
    },
    { id: toNodeId(GPT_NODE_ID), version },
  )
}

async function savedWorkflow(page: Page): Promise<ComfyWorkflowJSON> {
  return page.evaluate(async () => (await window.app!.graphToPrompt()).workflow)
}

/** The saved workflow with the seed link's input fed from the agent source. */
function withSeedInputRewired(
  workflow: ComfyWorkflowJSON,
  linkId: number,
): ComfyWorkflowJSON {
  const copy = structuredClone(workflow)
  const gpt = copy.nodes.find((node) => String(node.id) === String(GPT_NODE_ID))
  const slot = gpt?.inputs?.findIndex((input) => input.name === IMAGE_1_NAME)
  if (!gpt?.inputs || slot === undefined || slot < 0)
    throw new Error('saved workflow lacks the seed input')
  const links: unknown[] = (copy.links ?? []).filter((raw) =>
    Array.isArray(raw) ? raw[0] !== SEED_LINK_ID : raw.id !== SEED_LINK_ID,
  )
  links.push([linkId, SOURCE_AGENT_ID, 0, GPT_NODE_ID, slot, 'IMAGE'])
  copy.links = links as ComfyWorkflowJSON['links']
  gpt.inputs[slot].link = linkId
  rewireSourceOutputs(copy, linkId)
  copy.last_link_id = Math.max(Number(copy.last_link_id ?? 0), linkId)
  return copy
}

function rewireSourceOutputs(copy: ComfyWorkflowJSON, linkId: number) {
  for (const node of copy.nodes)
    for (const output of node.outputs ?? []) {
      output.links = (output.links ?? []).filter((id) => id !== SEED_LINK_ID)
      if (String(node.id) === String(SOURCE_AGENT_ID)) output.links.push(linkId)
    }
}

async function seedSlotLink(page: Page) {
  return page.evaluate(
    ({ id, name }) => {
      const node = window.app!.graph.getNodeById(id)
      const index = node?.inputs.findIndex((input) => input.name === name)
      if (!node || index === undefined || index < 0) return null
      const link = node.getInputLink(index)
      return link ? { id: link.id, origin: String(link.origin_id) } : null
    },
    { id: toNodeId(GPT_NODE_ID), name: IMAGE_1_NAME },
  )
}

test.describe(
  'Reload link repair leaves live-only inputs alone',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 120_000 })

    test('keeps a connection the document never saw on the repaired input', async ({
      autogrowHandWiredLink: { page, host, hostSocket },
    }) => {
      test.info().annotations.push({
        type: 'regression',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5057734920',
      })
      const rewired = withSeedInputRewired(
        await savedWorkflow(page),
        LIVE_ONLY_LINK_ID,
      )
      expect(host.link(LIVE_ONLY_LINK_ID)).toBeUndefined()

      await reloadInPlace(page, rewired)
      expect(await seedSlotLink(page)).toEqual({
        id: LIVE_ONLY_LINK_ID,
        origin: String(SOURCE_AGENT_ID),
      })

      // A later document frame settles the follower; the live-only
      // connection must still hold the input.
      hostSocket.send(
        host.apply([
          {
            op: 'set_node_field',
            node_id: SOURCE_A_ID,
            field: 'title',
            value: 'Settled reference',
          },
        ]),
      )
      await expect
        .poll(() =>
          page.evaluate(
            (id) => window.app!.graph.getNodeById(id)?.title,
            toNodeId(SOURCE_A_ID),
          ),
        )
        .toBe('Settled reference')
      expect(await seedSlotLink(page)).toEqual({
        id: LIVE_ONLY_LINK_ID,
        origin: String(SOURCE_AGENT_ID),
      })
    })

    test('repairs an input whose reloaded link the document already replaced', async ({
      autogrowHandWiredLink: { page, host, hostSocket },
    }) => {
      test.info().annotations.push({
        type: 'regression',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25935 (deleted-link inverse)',
      })
      const older = await savedWorkflow(page)
      // Two batches: ops in one batch share a stamp counter, so the connect
      // could lose the input register to the disconnect on the op id tiebreak.
      hostSocket.send(
        host.apply([
          {
            op: 'disconnect',
            link_id: SEED_LINK_ID,
            to_node: GPT_NODE_ID,
            to_slot: 0,
          },
        ]),
      )
      hostSocket.send(
        host.apply([
          {
            op: 'connect',
            link_id: PEER_REPLACEMENT_LINK_ID,
            from_node: SOURCE_AGENT_ID,
            from_slot: 0,
            to_node: GPT_NODE_ID,
            to_slot: 0,
            link_type: 'IMAGE',
          },
        ]),
      )
      await expect
        .poll(() => seedSlotLink(page), { timeout: SETTLE_TIMEOUT })
        .toEqual({
          id: PEER_REPLACEMENT_LINK_ID,
          origin: String(SOURCE_AGENT_ID),
        })

      await reloadInPlace(page, older)

      await expect
        .poll(() => seedSlotLink(page), { timeout: SETTLE_TIMEOUT })
        .toEqual({
          id: PEER_REPLACEMENT_LINK_ID,
          origin: String(SOURCE_AGENT_ID),
        })
      expect(host.link(SEED_LINK_ID)).toBeUndefined()
    })
  },
)
