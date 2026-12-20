import { expect, mergeTests } from '@playwright/test'
import type { Route } from '@playwright/test'
import type { AgentPostMessageRequest } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { agentTest } from '@e2e/fixtures/agentPanelFixture'
import { workflowSelectionTest } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { agentReplayNodeDefs } from '@e2e/fixtures/data/agentReplayNodeDefs'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const test = mergeTests(agentTest, workflowSelectionTest)

const zDraftContent = z
  .object({
    nodes: z.array(
      z.object({ id: z.union([z.string(), z.number()]) }).passthrough(),
    ),
  })
  .passthrough()

const PROMPT = 'What does this workflow do?'

test.describe(
  'The first Agent turn on a tab the user has never saved',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.use({ nodeDefinitions: agentReplayNodeDefs })

    test('names the tab as selected-but-unbound and carries its canvas', async ({
      page,
      workflowSelection,
    }) => {
      test.setTimeout(30_000)

      const posted: AgentPostMessageRequest[] = []
      await page.route('**/api/agent/threads/*/messages', (route: Route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.fallback()
        posted.push(zAgentPostMessageRequest.parse(request.postDataJSON()))
        const accepted: AgentTurnAccepted = {
          thread_id: '2f1d9c4a-6b3e-4a70-8c15-9d0e7f2a3b41',
          message_id: '5c7e1a2b-8d4f-4e93-a016-3b8c5d9e0f12',
          workflow_id: 'b3e5d7f9-1a2c-4d6e-8f01-2a3b4c5d6e7f',
        }
        return route.fulfill({ ...jsonRoute(accepted), status: 202 })
      })

      const panel = page.locator('#agent-panel-root')
      const topbar = new Topbar(page)

      await test.step('user opens the Agent and saves the tab they started on', async () => {
        await new AgentPanel(page).open()
        const saving = topbar.saveWorkflowAs('Unsaved Workflow')
        await expect.poll(() => workflowSelection.savedPaths.length).toBe(1)
        workflowSelection.finishSave(true)
        await saving
      })

      await test.step('user opens a brand new tab and starts a chat on it', async () => {
        await page
          .getByRole('button', {
            name: enMessages.sideToolbar.newBlankWorkflow,
            exact: true,
          })
          .click()
        await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow (2)')
        await panel
          .getByRole('button', { name: enMessages.agent.newChat })
          .click()
      })

      const addedId =
        await test.step('user adds a node to the new tab through the createNode and graph.add path every add uses', () =>
          page.evaluate(() => {
            const node = window.LiteGraph!.createNode('KSampler')
            if (!node) throw new Error('KSampler is not a registered node type')
            node.pos = [300, 200]
            window.app!.graph.add(node)
            return String(node.id)
          }))

      const onScreenNodeIds = await page.evaluate(() =>
        window.app!.graph.nodes.map((node) => String(node.id)).toSorted(),
      )
      expect(onScreenNodeIds).toEqual([addedId])

      await test.step('user sends their first message on that tab', async () => {
        await panel.getByRole('textbox').fill(PROMPT)
        await panel.getByRole('button', { name: enMessages.agent.send }).click()
        await expect.poll(() => posted.length).toBe(1)
      })

      await test.step('the turn says a tab is selected, it just has no id yet', () => {
        expect(
          posted[0].workflow_id ?? null,
          'a tab the user never saved has no cloud workflow id to name',
        ).toBeNull()
        expect(posted[0].current_tab).toBeUndefined()
        expect(
          posted[0].current_tab_unbound,
          'without this the server presents the turn as having no workflow selected',
        ).toBe(true)
      })

      await test.step('the turn carries the canvas the minted workflow must start from', () => {
        const content = posted[0].draft?.content
        expect(
          content,
          'an unbound target sent without its draft mints an empty workflow',
        ).toBeTruthy()
        const { nodes } = zDraftContent.parse(content)
        expect(nodes.map((node) => String(node.id)).toSorted()).toEqual(
          onScreenNodeIds,
        )
      })
    })
  },
)
