import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { groupedHistoryTest as test } from '@e2e/fixtures/agentChatHistoryGroupedFixture'
import {
  GROUPED_HISTORY_THREADS,
  GROUPED_HISTORY_WORKFLOWS
} from '@e2e/fixtures/data/agent/chatHistoryGrouped'

test.describe(
  'Agent chat history grouped by workflow',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('pins current chat in 5-item Recent section, orders open and closed workflow groups, and reopens closed workflows', async ({
      groupedHistory
    }) => {
      await groupedHistory.openWorkflowFromHistory(
        GROUPED_HISTORY_THREADS.productCurrent.title,
        GROUPED_HISTORY_WORKFLOWS.product.name
      )
      await groupedHistory.openWorkflowFromHistory(
        GROUPED_HISTORY_THREADS.portraitOlder.title,
        GROUPED_HISTORY_WORKFLOWS.portrait.name
      )
      await groupedHistory.openHistory()

      await test.step('Recent caps at 5 chats with current pinned first, workflow subtitle, and no 3|5 toggle', async () => {
        await expect(
          groupedHistory.panel.root.getByRole('button', { name: /^[35]$/ })
        ).toHaveCount(0)

        const recentButtons =
          groupedHistory.panel.historyRecentRegion.getByRole('button', {
            name: new RegExp(
              `^(?!${enMessages.agent.copyMarkdown}$|${enMessages.agent.chatOptions}$).+`
            )
          })
        await expect(recentButtons).toHaveCount(5)
        await expect(recentButtons.nth(0)).toHaveAccessibleName(
          GROUPED_HISTORY_THREADS.portraitOlder.title
        )
        await expect(recentButtons.nth(0)).toContainText(
          GROUPED_HISTORY_WORKFLOWS.portrait.name
        )
        await expect(recentButtons.nth(1)).toHaveAccessibleName(
          GROUPED_HISTORY_THREADS.portraitCurrent.title
        )
        await expect(recentButtons.nth(2)).toHaveAccessibleName(
          GROUPED_HISTORY_THREADS.productCurrent.title
        )
        await expect(recentButtons.nth(2)).toContainText(
          GROUPED_HISTORY_WORKFLOWS.product.name
        )
      })

      await test.step('Workflows orders current open workflow first, other open workflows expanded, and closed workflows collapsed', async () => {
        const groupHeaders =
          groupedHistory.panel.historyWorkflowsRegion.locator(
            'button[aria-expanded][aria-controls]'
          )
        await expect(groupHeaders).toHaveText([
          GROUPED_HISTORY_WORKFLOWS.portrait.name,
          GROUPED_HISTORY_WORKFLOWS.product.name,
          GROUPED_HISTORY_WORKFLOWS.logo.name,
          GROUPED_HISTORY_WORKFLOWS.music.name,
          GROUPED_HISTORY_WORKFLOWS.controlnet.name,
          GROUPED_HISTORY_WORKFLOWS.lora.name,
          GROUPED_HISTORY_WORKFLOWS.bgswap.name,
          enMessages.agent.historyUntitledWorkflow
        ])

        await expect(
          groupedHistory.workflowHeader(GROUPED_HISTORY_WORKFLOWS.portrait.name)
        ).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowHeader(GROUPED_HISTORY_WORKFLOWS.product.name)
        ).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowHeader(
            GROUPED_HISTORY_WORKFLOWS.controlnet.name
          )
        ).toHaveAttribute('aria-expanded', 'false')
        await expect(
          groupedHistory.workflowHeader(
            enMessages.agent.historyUntitledWorkflow
          )
        ).toHaveAttribute('aria-expanded', 'false')
        await expect(
          groupedHistory.workflowChatButton(
            GROUPED_HISTORY_THREADS.controlnetRecent.title
          )
        ).toHaveCount(0)
      })

      await test.step('expanding a closed workflow reveals its chats and clicking one reopens the workflow tab', async () => {
        const controlnetHeader = groupedHistory.workflowHeader(
          GROUPED_HISTORY_WORKFLOWS.controlnet.name
        )
        await controlnetHeader.click()
        await expect(controlnetHeader).toHaveAttribute('aria-expanded', 'true')

        const closedChat = groupedHistory.workflowChatButton(
          GROUPED_HISTORY_THREADS.controlnetRecent.title
        )
        await expect(closedChat).toBeVisible()
        await closedChat.click()

        await expect(
          groupedHistory.topbar.getWorkflowTab(
            GROUPED_HISTORY_WORKFLOWS.controlnet.name
          )
        ).toBeVisible()
        await expect(groupedHistory.topbar.getActiveTab()).toContainText(
          GROUPED_HISTORY_WORKFLOWS.controlnet.name
        )
        await expect(groupedHistory.panel.userMessageBubbles).toHaveText([
          GROUPED_HISTORY_THREADS.controlnetRecent.prompt
        ])
      })
    })

    test('reuses workflow tab status visuals for waiting, failed, working, agent replied, and idle chats', async ({
      groupedHistory
    }) => {
      await groupedHistory.openMixedWorkflowTabsWithStatuses()
      await groupedHistory.openHistory()

      await expect(
        groupedHistory.statusIcon(
          groupedHistory.recentChatButton(
            GROUPED_HISTORY_THREADS.portraitCurrent.title
          )
        )
      ).toHaveAttribute('data-status', 'waiting')

      await expect(
        groupedHistory.statusIcon(
          groupedHistory.recentChatButton(
            GROUPED_HISTORY_THREADS.productCurrent.title
          )
        )
      ).toHaveAttribute('data-status', 'failed')

      await expect(
        groupedHistory.statusIcon(
          groupedHistory.recentChatButton(
            GROUPED_HISTORY_THREADS.logoCurrent.title
          )
        )
      ).toHaveAttribute('data-status', 'busy')

      await expect(
        groupedHistory.statusIcon(
          groupedHistory.recentChatButton(
            GROUPED_HISTORY_THREADS.musicCurrent.title
          )
        )
      ).toHaveAttribute('data-status', 'unseen')

      await expect(
        groupedHistory.statusIcon(
          groupedHistory.recentChatButton(
            GROUPED_HISTORY_THREADS.portraitOlder.title
          )
        )
      ).toHaveCount(0)
    })

    test('retains a closed unsaved workflow name in Chat history after closing and reopening the agent panel', async ({
      groupedHistory
    }) => {
      const scratchWorkflowName = 'Scratch Draft'
      const scratchPrompt = 'Draft color grading pass for scratch workflow'

      await test.step('open an unsaved temporary workflow and start a chat in it', async () => {
        await groupedHistory.openUnsavedWorkflow(scratchWorkflowName)
        await groupedHistory.startChatInActiveWorkflow(scratchPrompt)
        await groupedHistory.openHistory()
        await expect(
          groupedHistory.recentChatButton(scratchPrompt)
        ).toContainText(scratchWorkflowName)
        await expect(
          groupedHistory.workflowHeader(scratchWorkflowName)
        ).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowChatButton(scratchPrompt)
        ).toBeVisible()
        await groupedHistory.closeHistory()
      })

      await test.step('close the unsaved workflow by discarding changes', async () => {
        await groupedHistory.closeUnsavedWorkflowByDiscarding(
          scratchWorkflowName
        )
      })

      await test.step('close and reopen the agent panel', async () => {
        await groupedHistory.panel.close()
        await groupedHistory.panel.open()
        await groupedHistory.openHistory()
      })

      await test.step('Chat history still groups the chat under the unsaved workflow name', async () => {
        const recentRow = groupedHistory.recentChatButton(scratchPrompt)
        await expect(recentRow).toBeVisible()
        await expect(recentRow).toContainText(scratchWorkflowName)
        await expect(recentRow).not.toContainText(
          enMessages.agent.historyUntitledWorkflow
        )

        const scratchHeader = groupedHistory.workflowHeader(scratchWorkflowName)
        const untitledHeader = groupedHistory.workflowHeader(
          enMessages.agent.historyUntitledWorkflow
        )
        await expect(scratchHeader).toBeVisible()
        await expect(scratchHeader).toHaveAttribute('aria-expanded', 'false')
        await expect(untitledHeader).toHaveAttribute('aria-expanded', 'false')
        await expect(
          groupedHistory.workflowChatButton(scratchPrompt)
        ).toHaveCount(0)

        await scratchHeader.click()
        await expect(scratchHeader).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowChatButton(scratchPrompt)
        ).toBeVisible()

        await scratchHeader.click()
        await expect(scratchHeader).toHaveAttribute('aria-expanded', 'false')
        await untitledHeader.click()
        await expect(untitledHeader).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowChatButton(
            GROUPED_HISTORY_THREADS.unassignedOnly.title
          )
        ).toBeVisible()
        await expect(
          groupedHistory.workflowChatButton(scratchPrompt)
        ).toHaveCount(0)
      })
    })

    test('keeps two closed unnamed unsaved workflows in separate Chat history groups across panel remounts and reload', async ({
      groupedHistory
    }) => {
      const firstPrompt = 'First unnamed draft prompt for contrast pass'
      const secondPrompt = 'Second unnamed draft prompt for vignette pass'
      const unassignedTitle = GROUPED_HISTORY_THREADS.unassignedOnly.title

      const defaultWorkflowName =
        await test.step('create two unnamed unsaved workflows, start one chat in each, and discard both tabs', async () => {
          const firstTabName = await groupedHistory.openUnsavedWorkflow()
          await expect(groupedHistory.panel.userMessageBubbles).toHaveCount(0)
          const firstThreadId =
            await groupedHistory.startChatInActiveWorkflow(firstPrompt)
          await groupedHistory.closeUnsavedWorkflowByDiscarding(firstTabName)

          const secondTabName = await groupedHistory.openUnsavedWorkflow()
          expect(secondTabName).toBe(firstTabName)
          await expect(groupedHistory.panel.userMessageBubbles).toHaveCount(0)
          const secondThreadId =
            await groupedHistory.startChatInActiveWorkflow(secondPrompt)
          expect(secondThreadId).not.toBe(firstThreadId)
          await groupedHistory.closeUnsavedWorkflowByDiscarding(secondTabName)

          return firstTabName
        })

      await test.step('close and reopen the agent panel and verify both closed workflows stay separate groups', async () => {
        const secondDefaultGroupName = groupedHistory.duplicateWorkflowName(
          defaultWorkflowName,
          2
        )
        const untitledGroupName = enMessages.agent.historyUntitledWorkflow

        await groupedHistory.panel.close()
        await groupedHistory.panel.open()
        await groupedHistory.openHistory()

        const newerRecentRow = groupedHistory.recentChatButton(secondPrompt)
        const olderRecentRow = groupedHistory.recentChatButton(firstPrompt)
        await expect(newerRecentRow).toBeVisible()
        await expect(newerRecentRow).toContainText(defaultWorkflowName)
        await expect(newerRecentRow).not.toContainText(secondDefaultGroupName)
        await expect(olderRecentRow).toBeVisible()
        await expect(olderRecentRow).toContainText(secondDefaultGroupName)

        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          defaultWorkflowName,
          secondPrompt,
          [firstPrompt, unassignedTitle]
        )
        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          secondDefaultGroupName,
          firstPrompt,
          [secondPrompt, unassignedTitle]
        )
        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          untitledGroupName,
          unassignedTitle,
          [firstPrompt, secondPrompt]
        )
      })

      await test.step('reload the page and verify nameless closed workflows remain distinct from each other and from unbound chats', async () => {
        const firstUntitledGroupName = enMessages.agent.historyUntitledWorkflow
        const secondUntitledGroupName = groupedHistory.duplicateWorkflowName(
          firstUntitledGroupName,
          2
        )
        const thirdUntitledGroupName = groupedHistory.duplicateWorkflowName(
          firstUntitledGroupName,
          3
        )

        await groupedHistory.panel.reload()
        await groupedHistory.openHistory()

        const newerRecentRow = groupedHistory.recentChatButton(secondPrompt)
        const olderRecentRow = groupedHistory.recentChatButton(firstPrompt)
        await expect(newerRecentRow).toBeVisible()
        await expect(newerRecentRow).toContainText(firstUntitledGroupName)
        await expect(newerRecentRow).not.toContainText(secondUntitledGroupName)
        await expect(olderRecentRow).toBeVisible()
        await expect(olderRecentRow).toContainText(secondUntitledGroupName)

        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          firstUntitledGroupName,
          secondPrompt,
          [firstPrompt, unassignedTitle]
        )
        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          secondUntitledGroupName,
          firstPrompt,
          [secondPrompt, unassignedTitle]
        )
        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          thirdUntitledGroupName,
          unassignedTitle,
          [firstPrompt, secondPrompt]
        )
      })
    })
  }
)
