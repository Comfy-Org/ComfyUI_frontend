import { expect, mergeTests } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, webSocketFixture)

const containers = [
  {
    container: 'top-level',
    linePrefix: '',
    proseScope: (reply: Locator) => reply,
  },
  {
    container: 'blockquote',
    linePrefix: '> ',
    proseScope: (reply: Locator) => reply.locator('blockquote'),
  },
]

for (const { container, linePrefix, proseScope } of containers) {
  test.describe(
    `Agent reply tables (${container})`,
    { tag: ['@cloud', '@ui'] },
    () => {
      test.use({ connectWebSocketToServer: false })

      test(
        'scrolls wide tables without shifting reply text or the composer',
        {
          annotation: {
            type: 'regression',
            description: 'https://linear.app/comfyorg/issue/FRONT-4501',
          },
        },
        async ({ agentPanel, getAgentSocket, page, postedMessages }) => {
          const socket =
            await test.step('Stream a wide table into the narrow panel', async () => {
              await agentPanel.open()
              await agentPanel.resizeTo(420)
              const socket = await getAgentSocket()
              await agentPanel.sendMessage('Compare these workflow settings')
              await expect.poll(() => postedMessages).toHaveLength(1)

              const table = [
                '| Input | Model | Steps | Sampler | Scheduler | Output |',
                '| --- | --- | --- | --- | --- | --- |',
                '| Portrait | Base | 24 | Euler | Normal | Preview |',
              ].join('\n')
              const content = `${table}\n\nReady to continue.`
              const body = content
                .split('\n')
                .map((line) => `${linePrefix}${line}`)
                .join('\n')
              socket.send(
                JSON.stringify(
                  agentMessageDeltaEvent(
                    `[Workflow settings](https://example.com)\n\n${body}`,
                  ),
                ),
              )
              return socket
            })

          const conversation = agentPanel.root.getByTestId(
            TestIds.agent.conversationScroll,
          )
          const reply = conversation.getByTestId('markdown-stream').last()
          await expect(reply.getByRole('table')).toBeVisible()
          const prose = reply.getByText('Ready to continue.', { exact: true })
          await expect(prose).toBeVisible()
          await expect
            .poll(() =>
              conversation.evaluate(
                (element) => element.scrollWidth - element.clientWidth,
              ),
            )
            .toBe(0)

          const tableScroll = reply.getByRole('region', {
            name: 'Scrollable table',
          })

          const copyButton = reply.getByRole('button', { name: 'Copy table' })
          const expandButton = reply.getByRole('button', {
            name: 'Expand table',
          })

          await test.step('Reach and scroll the table with the keyboard', async () => {
            await expect(expandButton).toBeVisible()
            const proseBefore = await prose.boundingBox()
            const composerBefore = await agentPanel.composer.boundingBox()
            await reply.getByRole('link', { name: 'Workflow settings' }).focus()
            await page.keyboard.press('Tab')
            await expect(copyButton).toBeFocused()
            await page.keyboard.press('Tab')
            await expect(expandButton).toBeFocused()
            await page.keyboard.press('Tab')
            await expect(tableScroll).toBeFocused()
            await page.keyboard.press('ArrowRight')
            await expect
              .poll(() => tableScroll.evaluate((element) => element.scrollLeft))
              .toBeGreaterThan(0)
            expect(await prose.boundingBox()).toEqual(proseBefore)
            expect(await agentPanel.composer.boundingBox()).toEqual(
              composerBefore,
            )
          })

          await test.step('Keep table focus and position while more prose streams', async () => {
            const scrollLeft = await tableScroll.evaluate((element) => {
              element.scrollTo({
                left: element.scrollWidth,
                behavior: 'instant',
              })
              return element.scrollLeft
            })
            socket.send(
              JSON.stringify(agentMessageDeltaEvent(' More settings follow.')),
            )
            await expect(
              proseScope(reply).getByText(
                'Ready to continue. More settings follow.',
              ),
            ).toBeVisible()
            await expect(tableScroll).toBeFocused()
            await expect
              .poll(() => tableScroll.evaluate((element) => element.scrollLeft))
              .toBe(scrollLeft)
            socket.send(JSON.stringify(MESSAGE_DONE_EVENT))
          })

          await test.step('Expand shows every column at once and Escape closes it', async () => {
            await expandButton.click()
            const dialog = page.getByRole('dialog', { name: 'Table' })
            await expect(dialog).toBeVisible()
            const expandedTable = dialog.getByRole('table')
            await expect(
              expandedTable.getByRole('cell', { name: 'Preview' }),
            ).toBeInViewport()
            await expect
              .poll(() =>
                dialog
                  .getByRole('region', { name: 'Scrollable table' })
                  .evaluate(
                    (element) => element.scrollWidth - element.clientWidth,
                  ),
              )
              .toBe(0)
            await page.keyboard.press('Escape')
            await expect(dialog).toBeHidden()
          })

          await test.step('Fit all columns in the wider panel', async () => {
            await agentPanel.resizeTo(700)
            await expect
              .poll(() =>
                tableScroll.evaluate(
                  (element) => element.scrollWidth - element.clientWidth,
                ),
              )
              .toBe(0)
            await expect(
              reply.getByRole('cell', { name: 'Preview' }),
            ).toBeInViewport()
            await expect(expandButton).toBeHidden()
          })
        },
      )
    },
  )
}
