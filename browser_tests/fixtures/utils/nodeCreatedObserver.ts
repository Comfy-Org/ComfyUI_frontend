import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

import { installNodeCreatedObserver } from '@e2e/../tools/devtools/web/nodeCreatedObserver'

export async function recordNodeCreations(comfyPage: ComfyPage) {
  const titles = await comfyPage.page.evaluateHandle(installNodeCreatedObserver)
  return () => titles.jsonValue()
}
