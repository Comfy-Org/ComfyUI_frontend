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
    test('pins current chat in 5-item Recent section, orders open and closed workflow groups alongside flat single-chat rows, and reopens closed workflows', async ({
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

      await test.step('Workflows keeps 2+ chat workflows collapsible and flattens single-chat workflows in group order', async () => {
        const groupHeaders =
          groupedHistory.panel.historyWorkflowsRegion.locator(
            'button[aria-expanded][aria-controls]'
          )
        await expect(groupHeaders).toHaveText([
          GROUPED_HISTORY_WORKFLOWS.portrait.name,
          GROUPED_HISTORY_WORKFLOWS.product.name,
          GROUPED_HISTORY_WORKFLOWS.logo.name,
          GROUPED_HISTORY_WORKFLOWS.controlnet.name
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
          groupedHistory.workflowChatButton(
            GROUPED_HISTORY_THREADS.controlnetRecent.title
          )
        ).toHaveCount(0)

        await expect
          .poll(() =>
            groupedHistory
              .workflowPrimaryButtons()
              .evaluateAll((buttons) =>
                buttons.map(
                  (button) =>
                    button.getAttribute('aria-label') ??
                    button.textContent.trim()
                )
              )
          )
          .toEqual([
            GROUPED_HISTORY_WORKFLOWS.portrait.name,
            GROUPED_HISTORY_THREADS.portraitCurrent.title,
            GROUPED_HISTORY_THREADS.portraitOlder.title,
            GROUPED_HISTORY_WORKFLOWS.product.name,
            GROUPED_HISTORY_THREADS.productCurrent.title,
            GROUPED_HISTORY_THREADS.productOlder.title,
            GROUPED_HISTORY_WORKFLOWS.logo.name,
            GROUPED_HISTORY_THREADS.musicCurrent.title,
            GROUPED_HISTORY_WORKFLOWS.controlnet.name,
            GROUPED_HISTORY_THREADS.loraOnly.title,
            GROUPED_HISTORY_THREADS.bgswapOnly.title,
            GROUPED_HISTORY_THREADS.unassignedOnly.title
          ])

        await groupedHistory.expectFlatWorkflowRow(
          GROUPED_HISTORY_THREADS.musicCurrent.title,
          GROUPED_HISTORY_WORKFLOWS.music.name
        )
        await groupedHistory.expectFlatWorkflowRow(
          GROUPED_HISTORY_THREADS.loraOnly.title,
          GROUPED_HISTORY_WORKFLOWS.lora.name
        )
        await groupedHistory.expectFlatWorkflowRow(
          GROUPED_HISTORY_THREADS.bgswapOnly.title,
          GROUPED_HISTORY_WORKFLOWS.bgswap.name
        )
        await groupedHistory.expectFlatWorkflowRow(
          GROUPED_HISTORY_THREADS.unassignedOnly.title,
          enMessages.agent.historyUntitledWorkflow
        )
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

      await groupedHistory.expectFlatWorkflowRow(
        GROUPED_HISTORY_THREADS.musicCurrent.title,
        GROUPED_HISTORY_WORKFLOWS.music.name
      )
      await expect(
        groupedHistory.statusIcon(
          groupedHistory.workflowChatButton(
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
      const firstScratchPrompt = 'Draft color grading pass for scratch workflow'
      const secondScratchPrompt = 'Draft sharpening pass for scratch workflow'

      await test.step('open an unsaved temporary workflow and start two chats in it', async () => {
        await groupedHistory.openUnsavedWorkflow(scratchWorkflowName)
        await groupedHistory.startChatInActiveWorkflow(firstScratchPrompt)
        await groupedHistory.startNewChatInActiveWorkflow(secondScratchPrompt)
        await groupedHistory.openHistory()
        await expect(
          groupedHistory.recentChatButton(secondScratchPrompt)
        ).toContainText(scratchWorkflowName)
        await expect(
          groupedHistory.workflowHeader(scratchWorkflowName)
        ).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowChatButton(firstScratchPrompt)
        ).toBeVisible()
        await expect(
          groupedHistory.workflowChatButton(secondScratchPrompt)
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

      await test.step('Chat history still groups both chats under the unsaved workflow name', async () => {
        const recentRow = groupedHistory.recentChatButton(secondScratchPrompt)
        await expect(recentRow).toBeVisible()
        await expect(recentRow).toContainText(scratchWorkflowName)
        await expect(recentRow).not.toContainText(
          enMessages.agent.historyUntitledWorkflow
        )

        await groupedHistory.expectCollapsedWorkflowGroupContainsOnly(
          scratchWorkflowName,
          [firstScratchPrompt, secondScratchPrompt],
          [GROUPED_HISTORY_THREADS.unassignedOnly.title]
        )
        await groupedHistory.expectFlatWorkflowRow(
          GROUPED_HISTORY_THREADS.unassignedOnly.title,
          enMessages.agent.historyUntitledWorkflow,
          [scratchWorkflowName]
        )
      })
    })

    test('keeps two closed unnamed unsaved workflows separate in Chat history across panel remounts and reload', async ({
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

      await test.step('close and reopen the agent panel and verify both closed workflows stay distinct flat rows', async () => {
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

        await groupedHistory.expectFlatWorkflowRow(
          secondPrompt,
          defaultWorkflowName,
          [secondDefaultGroupName]
        )
        await groupedHistory.expectFlatWorkflowRow(
          firstPrompt,
          secondDefaultGroupName
        )
        await groupedHistory.expectFlatWorkflowRow(
          unassignedTitle,
          untitledGroupName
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

        await groupedHistory.expectFlatWorkflowRow(
          secondPrompt,
          firstUntitledGroupName,
          [secondUntitledGroupName]
        )
        await groupedHistory.expectFlatWorkflowRow(
          firstPrompt,
          secondUntitledGroupName
        )
        await groupedHistory.expectFlatWorkflowRow(
          unassignedTitle,
          thirdUntitledGroupName
        )
      })
    })

    test('renders single-chat workflows as flat rows with active, reopen, rename, delete, and upgrade-to-group behavior', async ({
      groupedHistory,
      page
    }) => {
      const loraTitle = GROUPED_HISTORY_THREADS.loraOnly.title
      const loraName = GROUPED_HISTORY_WORKFLOWS.lora.name
      const bgswapTitle = GROUPED_HISTORY_THREADS.bgswapOnly.title
      const bgswapName = GROUPED_HISTORY_WORKFLOWS.bgswap.name
      const renamedLoraTitle = 'Portrait LoRA v2'
      const secondLoraPrompt = 'Tune LoRA learning rate'

      await test.step('clicking a closed flat single-chat row reopens its workflow tab directly', async () => {
        await groupedHistory.openHistory()
        await groupedHistory.expectFlatWorkflowRow(loraTitle, loraName)
        await expect(groupedHistory.workflowChatButton(loraTitle)).toHaveClass(
          /text-muted-foreground/
        )

        await groupedHistory.workflowChatButton(loraTitle).click()

        await expect(
          groupedHistory.topbar.getWorkflowTab(loraName)
        ).toBeVisible()
        await expect(groupedHistory.topbar.getActiveTab()).toContainText(
          loraName
        )
        await expect(groupedHistory.panel.userMessageBubbles).toHaveText([
          GROUPED_HISTORY_THREADS.loraOnly.prompt
        ])
      })

      await test.step('the active open single-chat row moves to the top with open active styling and visible spacing between adjacent rows', async () => {
        await groupedHistory.openHistory()

        await expect(
          groupedHistory.workflowPrimaryButtons().first()
        ).toHaveAccessibleName(loraTitle)
        await groupedHistory.expectFlatWorkflowRow(loraTitle, loraName)
        await expect(groupedHistory.workflowChatButton(loraTitle)).toHaveClass(
          /text-foreground/
        )

        const activeBg = await groupedHistory
          .workflowFlatRowContainer(loraTitle)
          .evaluate((el) => getComputedStyle(el).backgroundColor)
        const inactiveBg = await groupedHistory
          .workflowFlatRowContainer(bgswapTitle)
          .evaluate((el) => getComputedStyle(el).backgroundColor)
        expect(activeBg).not.toBe('rgba(0, 0, 0, 0)')
        expect(activeBg).not.toBe(inactiveBg)

        const bgswapBox = await groupedHistory
          .workflowFlatRowContainer(bgswapTitle)
          .boundingBox()
        const unassignedBox = await groupedHistory
          .workflowFlatRowContainer(
            GROUPED_HISTORY_THREADS.unassignedOnly.title
          )
          .boundingBox()
        expect(bgswapBox).not.toBeNull()
        expect(unassignedBox).not.toBeNull()
        expect(
          unassignedBox!.y - (bgswapBox!.y + bgswapBox!.height)
        ).toBeGreaterThanOrEqual(1.5)
      })

      await test.step('renaming a flat single-chat row in Workflows updates both sections with a single editor', async () => {
        await groupedHistory.openWorkflowFlatRowMenu(loraTitle)
        await page
          .getByRole('menuitem', { name: enMessages.g.rename, exact: true })
          .click()

        const editor = groupedHistory.panel.root.getByRole('textbox', {
          name: enMessages.g.rename,
          exact: true
        })
        await expect(editor).toHaveCount(1)
        await expect(editor).toBeFocused()
        await editor.fill(renamedLoraTitle)
        await editor.press('Enter')
        await expect(editor).toHaveCount(0)

        await groupedHistory.expectFlatWorkflowRow(renamedLoraTitle, loraName)
        await expect(
          groupedHistory.recentChatButton(renamedLoraTitle)
        ).toContainText(loraName)
      })

      await test.step('deleting a flat single-chat row in Workflows removes it from both sections', async () => {
        await groupedHistory.expectFlatWorkflowRow(bgswapTitle, bgswapName)
        await groupedHistory.openWorkflowFlatRowMenu(bgswapTitle)
        await page
          .getByRole('menuitem', { name: enMessages.g.delete, exact: true })
          .click()

        await expect(
          groupedHistory.workflowChatButton(bgswapTitle)
        ).toHaveCount(0)
        await expect(groupedHistory.recentChatButton(bgswapTitle)).toHaveCount(
          0
        )
      })

      await test.step('starting a second chat in the open workflow converts its flat row into a collapsible group', async () => {
        await groupedHistory.closeHistory()
        await groupedHistory.startNewChatInActiveWorkflow(secondLoraPrompt)
        await groupedHistory.openHistory()

        const loraHeader = groupedHistory.workflowHeader(loraName)
        await expect(loraHeader).toBeVisible()
        await expect(loraHeader).toHaveAttribute('aria-expanded', 'true')
        await expect(
          groupedHistory.workflowChatButton(secondLoraPrompt)
        ).toBeVisible()
        await expect(
          groupedHistory.workflowChatButton(renamedLoraTitle)
        ).toBeVisible()
      })
    })
  }
)
