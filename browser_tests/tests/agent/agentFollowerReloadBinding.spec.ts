import type { ModelFolderInfo } from '@comfyorg/api-client/types'
import type { AgentRunMode, JobsListResponse } from '@comfyorg/ingest-types'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'

// Explicit reattachment after navigation, not automatic restoration of the old
// page-session binding. See https://github.com/Comfy-Org/ComfyUI_frontend/pull/16849
test.describe(
  'Agent saved-workflow reattachment',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: 'agent-rec-set-widget-existing' })

    test.beforeEach(async ({ page }) => {
      const folders: ModelFolderInfo[] = []
      await page.route('**/api/experiment/models', (route) =>
        route.fulfill(jsonRoute(folders)),
      )
      const jobs: JobsListResponse = {
        jobs: [],
        pagination: { offset: 0, limit: 200, total: 0, has_more: false },
      }
      await page.route('**/api/jobs?*', (route) =>
        route.fulfill(jsonRoute(jobs)),
      )
      const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
      await page.route('**/api/agent/run-mode', (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        return route.fulfill(jsonRoute(runMode))
      })
    })

    test('reloads a saved workflow and receives a fresh host edit after a new turn', async ({
      agentConversation,
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      await agentConversation.persistSavedWorkflow()
      await agentConversation.runTurns()
      const prompt = agentConversation.vueNodes
        .getNodeLocator('6')
        .getByRole('textbox')
      await prompt.fill('saved before reload')
      await agentConversation.topbar.saveWorkflowAs('Reload reattachment')
      const beforePath = testInfo.outputPath('before-reload.png')
      await page.screenshot({ path: beforePath })
      await testInfo.attach('before-reload', {
        path: beforePath,
        contentType: 'image/png',
      })

      const restoredContent = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          decodeURIComponent(new URL(response.url()).pathname) ===
            '/api/userdata/workflows/Reload reattachment.json',
        { timeout: 60_000 },
      )
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
      await expect(
        agentConversation.topbar.getWorkflowTab('Reload reattachment'),
      ).toBeVisible({ timeout: 30_000 })
      await agentConversation.topbar
        .getWorkflowTab('Reload reattachment')
        .click()
      expect((await restoredContent).ok()).toBe(true)
      await expect(prompt).toHaveValue('saved before reload')
      const before = agentConversation.subscribeCount()
      await agentConversation.sendPrompt()
      await expect
        .poll(() => agentConversation.subscribeCount())
        .toBeGreaterThan(before)

      // The edit was never judged before the reload, so this page resends it
      // under its original op_id and holds it until the host answers. A host
      // write that lands meanwhile must not overwrite it on the canvas.
      const [editId] =
        agentConversation
          .humanOpFrames()
          .find((frame) => frame.ops.includes('set_widget:6'))?.opIds ?? []
      expect(editId).toBeDefined()
      await expect
        .poll(
          () =>
            agentConversation
              .humanOpFrames()
              .filter((frame) => frame.opIds.includes(editId)).length,
        )
        .toBe(2)
      const prefix = agentConversation.vueNodes
        .getNodeLocator('9')
        .getByRole('textbox')
      agentConversation.pushHostOps([
        {
          op: 'set_widget',
          node_id: 6,
          widget: 'text',
          value: 'host edit before the resend is judged',
        },
      ])
      agentConversation.pushHostOps([
        {
          op: 'set_widget',
          node_id: 9,
          widget: 'filename_prefix',
          value: 'later frame',
        },
      ])
      // Frames apply in order, so the later frame rendering proves the
      // earlier one reached the follower and was held back.
      await expect(prefix).toHaveValue('later frame')
      await expect(prompt).toHaveValue('saved before reload')

      // The host judges both sends of the edit, the one from before the
      // reload and its resend, retiring the hold.
      expect([
        agentConversation.releaseHeldHumanOps(),
        agentConversation.releaseHeldHumanOps(),
        agentConversation.releaseHeldHumanOps(),
      ]).toEqual([1, 1, 0])

      // This value was never saved or recorded. Only the post-reload live
      // subscription can deliver it; a stale local canvas cannot satisfy it.
      agentConversation.pushHostOps([
        {
          op: 'set_widget',
          node_id: 6,
          widget: 'text',
          value: 'fresh host edit after reload',
        },
      ])
      await expect(prompt).toHaveValue('fresh host edit after reload')
      const afterPath = testInfo.outputPath('after-host-edit.png')
      await page.screenshot({ path: afterPath })
      await testInfo.attach('after-host-edit', {
        path: afterPath,
        contentType: 'image/png',
      })
    })
  },
)
