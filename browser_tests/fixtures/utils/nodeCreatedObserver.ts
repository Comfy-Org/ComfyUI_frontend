import { installNodeCreatedObserver } from '@e2e/../tools/devtools/web/nodeCreatedObserver'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

export async function recordNodeCreations(comfyPage: ComfyPage) {
  const titles = await comfyPage.page.evaluateHandle(installNodeCreatedObserver)
  return () => titles.jsonValue()
}
