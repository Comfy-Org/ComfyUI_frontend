import type { Page } from '@playwright/test'

export async function dispatchApiCustomEvent(
  page: Page,
  type: string,
): Promise<void> {
  await page.evaluate((eventType) => {
    EventTarget.prototype.dispatchEvent.call(
      window.app!.api,
      new CustomEvent(eventType),
    )
  }, type)
}
