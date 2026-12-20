import type { Locator, Page } from '@playwright/test'

import { comfyExpect as expect } from '@e2e/fixtures/utils/customMatchers'

export class EmbeddedChat {
  public readonly region: Locator
  public readonly conversation: Locator
  public readonly entries: Locator
  public readonly message: Locator
  public readonly send: Locator
  public readonly status: Locator

  constructor(page: Page) {
    this.region = page.getByRole('region', { name: 'Chat', exact: true })
    this.conversation = this.region.getByRole('log', { name: 'Conversation' })
    this.entries = this.conversation.getByRole('article')
    this.message = this.region.getByRole('textbox', {
      name: 'Message',
      exact: true,
    })
    this.send = this.region.getByRole('button', { name: 'Send', exact: true })
    this.status = this.region.getByRole('status')
  }

  async expectPromptRightAligned(prompt: string, reply: string) {
    const promptText = this.conversation.getByText(prompt, { exact: true })
    const replyText = this.conversation.getByText(reply, { exact: true })
    await expect
      .poll(
        async () => {
          const [promptBox, replyBox] = await Promise.all([
            promptText.boundingBox(),
            replyText.boundingBox(),
          ])
          return (
            promptBox &&
            replyBox && {
              promptStartsRightOfReply: promptBox.x > replyBox.x,
              sameRightEdge:
                Math.abs(
                  promptBox.x + promptBox.width - (replyBox.x + replyBox.width),
                ) < 1,
            }
          )
        },
        { message: `"${prompt}" sits on the right, "${reply}" on the left` },
      )
      .toEqual({ promptStartsRightOfReply: true, sameRightEdge: true })
  }
}
