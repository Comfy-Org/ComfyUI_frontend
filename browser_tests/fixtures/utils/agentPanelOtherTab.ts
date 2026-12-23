import type { Page } from '@playwright/test'

export async function inAnotherTab(
  page: Page,
  write: (otherTab: Page) => Promise<void>,
): Promise<void> {
  const otherTab = await page.context().newPage()
  const otherTabUrl = `${new URL(page.url()).origin}/__other-agent-tab`
  await otherTab.route(otherTabUrl, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  )
  await otherTab.goto(otherTabUrl)
  await write(otherTab)
  await otherTab.close()
}

/** Writes what closing the Agent panel writes in another tab. */
export async function closePanelInAnotherTab(page: Page): Promise<void> {
  await inAnotherTab(page, (otherTab) =>
    otherTab.evaluate(() => {
      localStorage.setItem('Comfy.AgentPanel.open', 'false')
      localStorage.setItem(
        'Comfy.AgentPanel.autoOpenEnded',
        crypto.randomUUID(),
      )
    }),
  )
}
