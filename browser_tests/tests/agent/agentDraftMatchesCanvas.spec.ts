import { expect } from '@playwright/test'
import type { Route } from '@playwright/test'
import type { AgentPostMessageRequest } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'

const CASE = 'agent-rec-text-only-answer'
const ADD_POSITION: [number, number] = [900, 200]

const zDraftContent = z
  .object({
    nodes: z.array(
      z
        .object({
          id: z.union([z.string(), z.number()]),
          mode: z.number().optional(),
        })
        .passthrough(),
    ),
    groups: z.array(z.unknown()).optional(),
  })
  .passthrough()

const MODE_ALWAYS = 0
const MODE_MUTED = 2
const MODE_BYPASSED = 4

const MUTE_TARGET_ID = '6'
const MUTED_OPACITY = '0.5'

test.describe(
  'The draft an Agent turn posts matches the canvas the user is looking at',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CASE })

    test('carries the nodes, the group and the node modes the user can see', async ({
      agentConversation,
      page,
    }) => {
      test.setTimeout(90_000)

      const posted: AgentPostMessageRequest[] = []
      await page.route('**/api/agent/threads/*/messages', (route: Route) => {
        const request = route.request()
        if (request.method() === 'POST')
          posted.push(zAgentPostMessageRequest.parse(request.postDataJSON()))
        return route.fallback()
      })

      const addedId =
        await test.step('user adds a node of their own', async () => {
          const id = await agentConversation.addNodeOfType(
            'KSampler',
            ADD_POSITION,
          )
          await expect(
            agentConversation.vueNodes.getNodeLocator(id),
          ).toBeVisible()
          return id
        })

      const canvasGroup =
        await test.step('user groups it with Ctrl+G', async () => {
          await agentConversation.vueNodes.selectNode(addedId)
          await expect(agentConversation.vueNodes.emphasizedNodes).toHaveCount(
            1,
          )
          await page.keyboard.press('Control+g')
          await expect
            .poll(() =>
              page.evaluate(() => window.app!.graph.serialize().groups.length),
            )
            .toBe(1)
          return page.evaluate(() => window.app!.graph.serialize().groups[0])
        })

      await test.step('user mutes one seed node and bypasses another', async () => {
        await agentConversation.vueNodes.selectNode('6')
        await page.keyboard.press('Control+m')
        await agentConversation.vueNodes.selectNode('8')
        await page.keyboard.press('Control+b')
        await expect
          .poll(() =>
            page.evaluate(() => {
              const modeOf = (id: string) =>
                window.app!.graph.nodes.find((node) => String(node.id) === id)
                  ?.mode
              return { muted: modeOf('6'), bypassed: modeOf('8') }
            }),
          )
          .toEqual({ muted: MODE_MUTED, bypassed: MODE_BYPASSED })
      })

      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      )

      const onScreenNodeIds =
        await agentConversation.vueNodes.nodes.evaluateAll((nodes) =>
          nodes
            .map((node) => node.getAttribute('data-node-id') ?? '')
            .toSorted(),
        )
      expect(onScreenNodeIds).toContain(addedId)

      await test.step('user sends a prompt', async () => {
        await agentConversation.sendPrompt(0)
        await expect.poll(() => posted.length).toBe(1)
      })

      const draft = await test.step('the turn carried a draft at all', () => {
        const content = posted[0].draft?.content
        expect(
          content,
          'the posted turn carried no draft snapshot',
        ).toBeTruthy()
        return zDraftContent.parse(content)
      })

      await test.step('story 34: every node the user can see is in the draft', () => {
        const ids = draft.nodes.map((node) => String(node.id)).toSorted()
        expect(ids).toEqual(onScreenNodeIds)
      })

      await test.step('story 48: the group the user made is in the draft', () => {
        expect(draft.groups ?? []).toEqual([canvasGroup])
      })

      await test.step('story 49: the muted and bypassed nodes are not reported as active', () => {
        const modeOf = (id: string) =>
          draft.nodes.find((node) => String(node.id) === id)?.mode
        expect(modeOf('6')).toBe(MODE_MUTED)
        expect(modeOf('8')).toBe(MODE_BYPASSED)
        expect(modeOf(addedId)).toBe(MODE_ALWAYS)
      })
    })

    test('mutes a node when the agent sets its mode, and the user can see it', async ({
      agentConversation,
      page,
    }) => {
      test.setTimeout(90_000)

      await test.step('replay the recorded turn so the follower is bound', () =>
        agentConversation.runTurns())

      const target = agentConversation.vueNodes.getNodeLocator(MUTE_TARGET_ID)
      await expect(target).toBeVisible()
      await expect(target).not.toHaveCSS('opacity', MUTED_OPACITY)

      await test.step('agent mutes the node', () => {
        agentConversation.pushHostOps([
          {
            op: 'set_node_field',
            node_id: Number(MUTE_TARGET_ID),
            field: 'mode',
            value: MODE_MUTED,
          },
        ])
      })

      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      )

      await test.step('the node is drawn muted', async () => {
        await expect(target).toHaveCSS('opacity', MUTED_OPACITY)
      })
    })
  },
)
