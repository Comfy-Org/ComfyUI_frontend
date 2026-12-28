import type { Page } from '@playwright/test'

export type LiveResourceCensus = {
  workers: number
  documentKeydownListeners: number
}

async function countDocumentListeners(
  page: Page,
  type: string,
): Promise<number> {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: 'document',
    })
    if (!result.objectId) throw new Error('document has no remote object id')
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', {
      objectId: result.objectId,
    })
    return listeners.filter((listener) => listener.type === type).length
  } finally {
    await cdp.detach()
  }
}

export async function takeLiveResourceCensus(
  page: Page,
): Promise<LiveResourceCensus> {
  return {
    workers: page.workers().length,
    documentKeydownListeners: await countDocumentListeners(page, 'keydown'),
  }
}
