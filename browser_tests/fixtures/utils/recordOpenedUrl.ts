import type { Page } from '@playwright/test'

function installOpenRecorder() {
  const record = (url: string) => {
    const { dataset } = document.documentElement
    dataset.openedUrl = url
    dataset.openedUrls = JSON.stringify([
      ...JSON.parse(dataset.openedUrls ?? '[]'),
      url,
    ])
  }
  const standInTab = new Proxy(window, {
    get: (target, property) =>
      property === 'location'
        ? {
            get href() {
              return document.documentElement.dataset.openedUrl ?? ''
            },
            set href(destination: string) {
              record(destination)
            },
          }
        : property === 'close'
          ? () => {}
          : Reflect.get(target, property),
    set: () => true,
  })
  window.open = (url) => {
    if (url) record(String(url))
    return standInTab
  }
}

export async function recordOpenedUrl(page: Page): Promise<void> {
  await page.addInitScript(installOpenRecorder)
}

export async function allowPopups(page: Page): Promise<void> {
  await page.evaluate(installOpenRecorder)
}

export async function openedUrls(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    JSON.parse(document.documentElement.dataset.openedUrls ?? '[]'),
  )
}
