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
      exact: true
    })
    this.send = this.region.getByRole('button', { name: 'Send', exact: true })
    this.status = this.region.getByRole('status')
  }

  async expectYoursRightOfReply(yours: string, reply: string) {
    const mine = this.conversation.getByText(yours, { exact: true })
    const theirs = this.conversation.getByText(reply, { exact: true })
    await expect
      .poll(
        async () => {
          const [a, b] = await Promise.all([
            mine.boundingBox(),
            theirs.boundingBox()
          ])
          return (
            a &&
            b && {
              yoursStartsRightOfReply: a.x > b.x,
              sameRightEdge: Math.abs(a.x + a.width - (b.x + b.width)) < 1
            }
          )
        },
        { message: `"${yours}" sits on the right, "${reply}" on the left` }
      )
      .toEqual({ yoursStartsRightOfReply: true, sameRightEdge: true })
  }
}
