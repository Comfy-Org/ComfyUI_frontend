import { expect } from '@playwright/test'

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

interface SerializedLink {
  originNodeId: string
  targetSlotName: string | undefined
}

interface SerializedWorkflow {
  nodes: { id: number | string; inputs?: { name: string; link?: unknown }[] }[]
  links?: unknown[]
}

function linkOriginsById(serialized: SerializedWorkflow): Map<number, string> {
  return new Map(
    (serialized.links ?? []).map((raw) => {
      const [id, originNodeId] = raw as [number, number]
      return [id, String(originNodeId)]
    }),
  )
}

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

const expectedLinks = [
  { originNodeId: String(SOURCE_AGENT_ID), targetSlotName: IMAGE_1_NAME },
  { originNodeId: String(SOURCE_HAND_ID), targetSlotName: IMAGE_2_NAME },
]

const SETTLE_TIMEOUT = 20_000

test.describe(
  'A hand-wired autogrow link survives a later agent turn',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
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

      await expect
        .poll(readImageInputs, {
          timeout: SETTLE_TIMEOUT,
          message:
            'the hand-wired second slot keeps its own name and link after the agent reconnects the first slot',
        })
        .toEqual(expectedImageInputs)

      const serialized = await page.evaluate(
        async () => (await window.app!.graphToPrompt()).workflow,
      )
      expect(
        linksOnAutogrowNode(serialized),
        'exactly these links in slot order; a duplicate, stale or extra link fails',
      ).toEqual(expectedLinks)
      expect(
        linkOriginsById(serialized).has(SEED_LINK_ID),
        'the displaced seed link is gone from the link table, not merely unreferenced',
      ).toBe(false)
    })
  },
)
