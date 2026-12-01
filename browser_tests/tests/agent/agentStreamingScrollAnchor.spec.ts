import { expect } from '@playwright/test'

import { agentStreamingScrollTest as test } from '@e2e/fixtures/agentStreamingScrollFixture'
import { pushDelta } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Agent streaming scroll anchor',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('keeps an earlier paragraph in view while more text streams', async ({
      agentPanel,
      getAgentSocket,
      page,
      scrollChat
    }) => {
      await agentPanel.open()

      const socket = await getAgentSocket()
      const turnId = await scrollChat.sendAndAccept(
        'Explain this workflow in detail'
      )
      pushDelta(socket, scrollChat.paragraphs(50, 'Paragraph'), turnId)

      const streamedReply = agentPanel.root
        .getByTestId('markdown-stream')
        .last()
      await expect(streamedReply).toContainText(
        'Paragraph 50: workflow detail.'
      )
      await expect
        .poll(() =>
          agentPanel.conversationScroll.evaluate(
            (element) => element.scrollHeight > element.clientHeight
          )
        )
        .toBe(true)

      await agentPanel.conversationScroll.hover()
      await page.mouse.wheel(0, -10_000)
      const firstParagraph = streamedReply.getByText(
        'Paragraph 1: workflow detail.',
        { exact: true }
      )
      await expect(firstParagraph).toBeInViewport()
      await expect(agentPanel.latestButton).toBeVisible()

      pushDelta(socket, scrollChat.paragraphs(25, 'New paragraph'), turnId)

      await expect(streamedReply).toContainText(
        'New paragraph 25: workflow detail.'
      )
      await expect(firstParagraph).toBeInViewport()
      await expect(agentPanel.latestButton).toBeVisible()
    })

    test('keeps a completed Worked summary in place when a long trace overflows a fitting chat and collapses', async ({
      agentPanel,
      scrollChat
    }) => {
      await agentPanel.open()
      await scrollChat.finishWorkedTurn({ steps: 80 })
      await expect(agentPanel.latestButton).toBeHidden()
      const before = await agentPanel.workSummaryTop()

      await test.step('expand the long Worked trace without moving the summary', async () => {
        await agentPanel.openWorkSummary()
        await expect(
          agentPanel.root.getByText('Step 80: check the graph.')
        ).toBeAttached()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeVisible()
      })

      await test.step('collapse the trace and keep the summary in place', async () => {
        await agentPanel.closeWorkSummary()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeHidden()
      })
    })

    test('keeps a Worked summary anchored and follows the next reply after it collapses in a long chat', async ({
      agentPanel,
      getAgentSocket,
      scrollChat
    }) => {
      await agentPanel.open()
      await scrollChat.finishWorkedTurnAfterLongReply()
      await expect(
        agentPanel.root.getByText('Done.', { exact: true })
      ).toBeInViewport()
      await expect(agentPanel.latestButton).toBeHidden()
      const before = await agentPanel.workSummaryTop()

      await test.step('expand the Worked trace at the bottom without moving the summary', async () => {
        await agentPanel.openWorkSummary()
        await expect(
          agentPanel.root.getByText('Step 3: check the graph.')
        ).toBeVisible()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeVisible()
      })

      await test.step('collapse the trace back to the bottom', async () => {
        await agentPanel.closeWorkSummary()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeHidden()
      })

      await test.step('follow a new streamed reply once the collapse settled at the bottom', async () => {
        const socket = await getAgentSocket()
        const nextTurn = await scrollChat.sendAndAccept(
          'Explain the next step in detail'
        )
        pushDelta(socket, scrollChat.paragraphs(50, 'Next step'), nextTurn)

        await expect(
          agentPanel.root.getByText('Next step 50: workflow detail.', {
            exact: true
          })
        ).toBeInViewport()
        await expect(agentPanel.latestButton).toBeHidden()
      })
    })

    test.describe('with room for an expanded trace', () => {
      test.use({ viewport: { width: 1280, height: 1000 } })

      test('follows a new reply once a fitting Worked trace finishes expanding', async ({
        agentPanel,
        getAgentSocket,
        scrollChat
      }) => {
        await agentPanel.open()
        await scrollChat.finishWorkedTurn({ steps: 3 })

        await test.step('expand the fitting Worked trace until its animation settles', async () => {
          await agentPanel.openWorkSummary()
          await expect(
            agentPanel.root.getByText('Step 3: check the graph.')
          ).toBeVisible()
        })

        await test.step('follow a new streamed reply after the trace settled at the bottom', async () => {
          const socket = await getAgentSocket()
          const nextTurn = await scrollChat.sendAndAccept(
            'Explain this workflow in detail'
          )
          pushDelta(socket, scrollChat.paragraphs(50, 'Paragraph'), nextTurn)

          await expect(
            agentPanel.root.getByText('Paragraph 50: workflow detail.', {
              exact: true
            })
          ).toBeInViewport()
          await expect(agentPanel.latestButton).toBeHidden()
        })
      })
    })
  }
)
