import {
  agentStreamingScrollTest as test,
  paragraphs,
} from '@e2e/fixtures/agentStreamingScrollFixture'
import { pushDelta } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'

test.describe(
  'Agent streaming scroll anchor',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('keeps an earlier paragraph in view while more text streams', async ({
      agentPanel,
      agentStreamingScroll,
      getAgentSocket,
      page,
    }) => {
      await agentPanel.open()

      const streamedReply = agentPanel.root
        .getByTestId('markdown-stream')
        .last()
      const firstParagraph = streamedReply.getByText(
        'Paragraph 1: workflow detail.',
        { exact: true },
      )

      const messageId =
        await test.step('stream an overflowing reply', async () => {
          const streamedMessageId = await agentStreamingScroll.streamReply(
            'Explain this workflow in detail',
            50,
            'Paragraph',
          )
          await expect(streamedReply).toContainText(
            'Paragraph 50: workflow detail.',
          )
          await expect
            .poll(() =>
              agentPanel.conversationScroll.evaluate(
                (element) => element.scrollHeight > element.clientHeight,
              ),
            )
            .toBe(true)
          return streamedMessageId
        })

      await test.step('read back to the first paragraph', async () => {
        await agentPanel.conversationScroll.hover()
        await page.mouse.wheel(0, -10_000)
        await expect(firstParagraph).toBeInViewport()
        await expect(agentPanel.latestButton).toBeVisible()
      })

      await test.step('new text streams without moving the reader', async () => {
        const socket = await getAgentSocket()
        pushDelta(socket, paragraphs(25, 'New paragraph'), messageId)
        await expect(streamedReply).toContainText(
          'New paragraph 25: workflow detail.',
        )
        await expect(firstParagraph).toBeInViewport()
        await expect(agentPanel.latestButton).toBeVisible()
      })
    })

    test('keeps a completed Worked summary in place when a long trace overflows a fitting chat and collapses', async ({
      agentPanel,
      agentStreamingScroll,
    }) => {
      await agentPanel.open()
      await agentStreamingScroll.finishWorkedTurn(80)
      await expect(agentPanel.latestButton).toBeHidden()
      const before = await agentPanel.workSummaryTop()

      await test.step('expand the long Worked trace without moving the summary', async () => {
        await agentStreamingScroll.openWorkSummaryAndSettle()
        await expect(
          agentPanel.root.getByText('Step 80: check the graph.'),
        ).toBeAttached()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeVisible()
      })

      await test.step('collapse the trace and keep the summary in place', async () => {
        await agentStreamingScroll.closeWorkSummaryAndSettle()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeHidden()
      })
    })

    test('keeps a Worked summary anchored and follows the next reply after it collapses in a long chat', async ({
      agentPanel,
      agentStreamingScroll,
    }) => {
      await agentPanel.open()
      await agentStreamingScroll.finishWorkedTurnAfterLongReply()
      await expect(
        agentPanel.root.getByText('Done.', { exact: true }),
      ).toBeInViewport()
      await expect(agentPanel.latestButton).toBeHidden()
      const before = await agentPanel.workSummaryTop()

      await test.step('expand the Worked trace without focusing the trigger so browser scroll anchoring is exercised', async () => {
        await agentStreamingScroll.openWorkSummaryWithoutFocusAndSettle()
        await expect(
          agentPanel.root.getByText('Step 3: check the graph.'),
        ).toBeVisible()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeVisible()
      })

      await test.step('collapse the trace back to the bottom', async () => {
        await agentStreamingScroll.closeWorkSummaryAndSettle()
        expect(await agentPanel.workSummaryTop()).toBeCloseTo(before, 0)
        await expect(agentPanel.latestButton).toBeHidden()
      })

      await test.step('follow a new streamed reply once the collapse settled at the bottom', async () => {
        await agentStreamingScroll.streamReply(
          'Explain the next step in detail',
          50,
          'Next step',
        )
        await expect(
          agentPanel.root.getByText('Next step 50: workflow detail.', {
            exact: true,
          }),
        ).toBeInViewport()
        await expect(agentPanel.latestButton).toBeHidden()
      })
    })

    test.describe('with room for an expanded trace', () => {
      test.use({ viewport: { width: 1280, height: 1000 } })

      test('follows a new reply once a fitting Worked trace finishes expanding', async ({
        agentPanel,
        agentStreamingScroll,
      }) => {
        await agentPanel.open()
        await agentStreamingScroll.finishWorkedTurn(3)

        await test.step('expand the fitting Worked trace until its animation settles', async () => {
          await agentStreamingScroll.openWorkSummaryAndSettle()
          await expect(
            agentPanel.root.getByText('Step 3: check the graph.'),
          ).toBeVisible()
        })

        await test.step('follow a new streamed reply after the trace settled at the bottom', async () => {
          await agentStreamingScroll.streamReply(
            'Explain this workflow in detail',
            50,
            'Paragraph',
          )
          await expect(
            agentPanel.root.getByText('Paragraph 50: workflow detail.', {
              exact: true,
            }),
          ).toBeInViewport()
          await expect(agentPanel.latestButton).toBeHidden()
        })
      })
    })
  },
)
