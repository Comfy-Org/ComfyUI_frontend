import type { Page } from '@playwright/test'
import type { GetPublishedWorkflowResponses } from '@comfyorg/ingest-types'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { WorkspaceStore } from '@e2e/types/globals'

export async function mockPublishedWorkflow(
  page: Page,
  published: GetPublishedWorkflowResponses[200],
): Promise<void> {
  await page.route(`**/workflows/published/${published.share_id}`, (route) =>
    route.fulfill(jsonRoute(published)),
  )
}

export function recordSignedOutShareRequests(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/api/signed_out/'))
      urls.push(request.url())
  })
  return urls
}

export async function activeWorkflowMode(page: Page): Promise<string> {
  return page.evaluate(() => {
    const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    return workflow?.activeMode ?? workflow?.initialMode ?? 'graph'
  })
}
