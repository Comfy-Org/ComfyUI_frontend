import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest, sentTurn } from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'

// Production (Android): tapping Send focuses the composer first, and the
// browser rejected ProseMirror's caret restore with IndexSizeError because
// the keyboard had changed the text before the editor read it. The click
// handler stopped there and the prompt was never sent.
const test = mergeTests(agentTest, webSocketFixture)

const PROMPT = 'Make the image warmer'

test.describe(
  'Agent composer Send when the caret restore is rejected',
  { tag: '@cloud' },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('sends the prompt and keeps the composer editable', async ({
      agentPanel,
      page,
      postedMessages,
    }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))

      await agentPanel.open()
      await agentPanel.composer.fill(PROMPT)

      await test.step('the browser rejects the next caret restore', async () => {
        // Move focus off the editor first, so the cleared selection below
        // does not reach the editor's own selection handling.
        await agentPanel.sendButton.focus()
        await page.evaluate(() => {
          const original = Selection.prototype.collapse
          const probe = window as Window & { caretRejections?: number }
          probe.caretRejections = 0
          Selection.prototype.collapse = function (...args) {
            if (probe.caretRejections === 0) {
              probe.caretRejections = 1
              throw new DOMException(
                "Failed to execute 'collapse' on 'Selection': The offset 10 is larger than the node's length (9).",
                'IndexSizeError',
              )
            }
            return original.apply(this, args)
          }
          document.getSelection()?.removeAllRanges()
        })
      })

      await test.step('user taps Send', async () => {
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).content).toContain(PROMPT)
        await expect(agentPanel.composer).toBeFocused()
      })

      await test.step('the rejection happened and did not escape', async () => {
        expect(
          await page.evaluate(
            () =>
              (window as Window & { caretRejections?: number }).caretRejections,
          ),
        ).toBe(1)
        expect(pageErrors).toEqual([])
      })

      await test.step('user keeps typing in the composer', async () => {
        await agentPanel.composer.pressSequentially('Next')
        await expect(agentPanel.composer).toContainText('Next')
      })
    })
  },
)
