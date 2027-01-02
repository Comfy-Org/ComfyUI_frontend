import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  GPT_NODE_ID,
  IMAGE_1_NAME,
  IMAGE_2_NAME,
  IMAGE_3_NAME,
  SEED_LINK_ID,
  SOURCE_AGENT_ID,
  SOURCE_HAND_ID,
  autogrowHandWiredLinkTest as test,
  sendSecondTurnAndReconnectFirstSlot,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'

interface SerializedLink {
  originNodeId: string
  targetSlotName: string | undefined
}

interface SerializedWorkflow {
  nodes: { id: number | string; inputs?: { name: string; link?: unknown }[] }[]
  links?: unknown[]
}

/** Link ids in the serialized workflow, resolved to their origin node id. */
function linkOriginsById(serialized: SerializedWorkflow): Map<number, string> {
  return new Map(
    (serialized.links ?? []).map((raw) => {
      const [id, originNodeId] = raw as [number, number]
      return [id, String(originNodeId)]
    }),
  )
}

/**
 * The exported workflow's links, resolved to the name of the slot each one
 * targets on the autogrow node — the same "slot name of a link" reading
 * `readAutogrowInputGroup` (`nodeInputLinks.ts`) does for the plain-canvas
 * case, done inline here because this graph never carries an autogrow
 * fixture the shared helper's node-id/prefix contract would apply to
 * unmodified.
 */
function linksOnAutogrowNode(serialized: SerializedWorkflow): SerializedLink[] {
  const node = serialized.nodes.find(
    (candidate) => String(candidate.id) === String(GPT_NODE_ID),
  )
  const linksById = linkOriginsById(serialized)
  return (node?.inputs ?? [])
    .filter((input) => typeof input.link === 'number')
    .map((input) => {
      const linkId = input.link as number
      const originNodeId = linksById.get(linkId)
      // A dangling link reference is real graph corruption, not a case to
      // paper over with a placeholder the caller's assertion would ignore.
      if (originNodeId === undefined) {
        throw new Error(
          `link ${linkId} on slot ${input.name} has no entry in the serialized workflow's links`,
        )
      }
      return { originNodeId, targetSlotName: input.name }
    })
}

const expectedImageInputs = [
  { name: IMAGE_1_NAME, originNodeId: String(SOURCE_AGENT_ID) },
  { name: IMAGE_2_NAME, originNodeId: String(SOURCE_HAND_ID) },
  { name: IMAGE_3_NAME, originNodeId: null },
]

// Order follows slot order (image_1, then image_2) — `toEqual` here, not
// `arrayContaining`, so a duplicate, stale, or extra link entry (e.g. the
// replaced seed link surviving under another slot) fails the assertion
// instead of being ignored as an unlisted array member.
const expectedLinks = [
  { originNodeId: String(SOURCE_AGENT_ID), targetSlotName: IMAGE_1_NAME },
  { originNodeId: String(SOURCE_HAND_ID), targetSlotName: IMAGE_2_NAME },
]

// A projection-dependent read that follows a real CRDT round trip; the
// default 5s budget is too tight for CI, matching the subscribe wait
// `agentAutogrowHandWiredLinkFixture.ts` widens for the same reason.
const SETTLE_TIMEOUT = 30_000

test.describe(
  'A hand-wired autogrow link survives a later agent turn',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 120_000 })

    test('exports the hand-wired link without advancing the sequential counter', async ({
      autogrowHandWiredLink: { page },
    }) => {
      test.info().annotations.push({
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5234',
      })
      const workflow = await page.evaluate(
        async () => (await window.app!.graphToPrompt()).workflow,
      )
      const ids = [...linkOriginsById(workflow)]
        .filter(([, origin]) => origin === String(SOURCE_HAND_ID))
        .map(([id]) => id)
      expect(ids).toHaveLength(1)
      expect(ids[0]).toBeGreaterThanOrEqual(2 ** 41)
      expect(workflow.last_link_id).toBe(SEED_LINK_ID)
    })

    test('keeps the hand-wired link on its own slot name after the agent reconnects another slot and sends', async ({
      autogrowHandWiredLink,
    }) => {
      const { page, readImageInputs } = autogrowHandWiredLink

      await sendSecondTurnAndReconnectFirstSlot(autogrowHandWiredLink)

      // The point of the fix: the agent's turn reconnected the first slot to
      // a different source, but the hand-wired second slot kept its own name
      // and its own link — it neither disappeared nor got relabelled to
      // whichever slot the agent's turn touched.
      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(expectedImageInputs)

      const serialized = await page.evaluate(
        async () => (await window.app!.graphToPrompt()).workflow,
      )
      expect(linksOnAutogrowNode(serialized)).toEqual(expectedLinks)
      // The seed link the agent's reconnect displaced must be gone outright,
      // not merely unreferenced by the slot it used to target.
      expect(linkOriginsById(serialized).has(SEED_LINK_ID)).toBe(false)

      const versionBeforeReload = await page.evaluate(
        () => window.app!.graph._version,
      )

      await page.evaluate(async (workflow) => {
        const app = window.app!
        const activeWorkflow = (app.extensionManager as WorkspaceStore).workflow
          .activeWorkflow
        if (!activeWorkflow) throw new Error('no active workflow to reload')
        await app.loadGraphData(workflow, true, true, activeWorkflow)
      }, serialized)
      await page.waitForFunction(
        ({ id, version }) => {
          const graph = window.app!.graph
          return graph.getNodeById(id) !== null && graph._version !== version
        },
        { id: toNodeId(GPT_NODE_ID), version: versionBeforeReload },
      )

      await expect
        .poll(readImageInputs, { timeout: SETTLE_TIMEOUT })
        .toEqual(expectedImageInputs)
      await expect
        .poll(
          async () =>
            linksOnAutogrowNode(
              await page.evaluate(
                async () => (await window.app!.graphToPrompt()).workflow,
              ),
            ),
          { timeout: SETTLE_TIMEOUT },
        )
        .toEqual(expectedLinks)
    })
  },
)
