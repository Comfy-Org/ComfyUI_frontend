import { expect } from '@playwright/test'
import type { AgentThreadListResponse } from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const OPEN_AGENT_LABEL = enMessages.agent.entryButton
const SHOW_HISTORY_LABEL = enMessages.agent.showChatHistory
const CHAT_OPTIONS_LABEL = enMessages.agent.chatOptions
const RENAME_LABEL = enMessages.g.rename

const PANEL_MOUNT_TIMEOUT = 30_000

const SEEDED_THREAD_ID = 'thread-rename-focus'
const SEEDED_TITLE = 'Seeded session'
const SEEDED_AT = new Date(0).toISOString()

async function seedOneThread(page: Parameters<typeof bootAgentApp>[0]) {
  const response = {
    pagination: { has_more: false, limit: 1, offset: 0, total: 1 },
    threads: [
      {
        created_at: SEEDED_AT,
        id: SEEDED_THREAD_ID,
        last_message_at: SEEDED_AT,
        message_count: 1,
        preview: SEEDED_TITLE,
        status: 'active',
        title: SEEDED_TITLE,
        updated_at: SEEDED_AT,
        workflow_id: '',
      },
    ],
  } satisfies AgentThreadListResponse

  await page.route('**/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(response)),
  )
}

test.describe('Agent chat history rename', { tag: '@cloud' }, () => {
  test('the rename editor survives the dropdown close focus restore', async ({
    page,
    agentFlagEnabled,
  }) => {
    await seedOneThread(page)
    await bootAgentApp(page, agentFlagEnabled)

    const openButton = page.getByRole('button', {
      name: OPEN_AGENT_LABEL,
      exact: true,
    })
    await expect(openButton).toBeVisible()
    const agentPanel = new AgentPanel(page)
    await agentPanel.open()

    await expect(
      page.getByTestId('docked-agent-panel'),
      'the docked shell renders before the async root, so a later failure points at the root',
    ).toBeVisible()
    await expect(page.locator('#agent-panel-root')).toBeVisible({
      timeout: PANEL_MOUNT_TIMEOUT,
    })

    await page.getByRole('button', { name: SHOW_HISTORY_LABEL }).click()

    const row = agentPanel.historyRecentRegion.getByText(SEEDED_TITLE)
    await expect(
      row,
      'positive anchor: if this fails the threads mock is wrong, and the run says nothing about the focus race',
    ).toBeVisible()

    await agentPanel.historyRecentRegion
      .getByRole('button', { name: CHAT_OPTIONS_LABEL })
      .click()
    const renameItem = page.getByRole('menuitem', { name: RENAME_LABEL })
    await expect(renameItem).toBeVisible()
    await renameItem.click()

    await expect(renameItem).toHaveCount(0)

    const editor = page.getByRole('textbox', { name: RENAME_LABEL })

    await expect(
      editor,
      'still mounted: cancelRename on blur unmounts it, so stolen focus shows here first',
    ).toBeVisible()

    await expect(
      editor,
      'focus is on the editor, not the menu trigger it was restored to',
    ).toBeFocused()

    await test.step('the editor is usable, not merely present: typing lands and Enter commits', async () => {
      await editor.fill('Renamed by fence')
      await editor.press('Enter')
      await expect(
        agentPanel.historyRecentRegion.getByText('Renamed by fence'),
      ).toBeVisible()
      await expect(editor).toHaveCount(0)
    })
  })
})
