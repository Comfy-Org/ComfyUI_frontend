import { getComfyWorkspaceOrigin } from '@/config/comfyApi'
import { isCloud } from '@/platform/distribution/types'
import { productLink } from '@/platform/links/productLink'

/** What "Back home" does here: open Desktop's Home, or go to the Comfy Workspace from Cloud. `undefined` where there is no home to go back to. */
export function backHomeAction(): (() => void) | undefined {
  const bridge = window.__comfyDesktop2
  if (bridge) {
    return bridge.showHome ? () => bridge.showHome?.() : undefined
  }
  if (!isCloud) return undefined
  const workspaceOrigin = getComfyWorkspaceOrigin()
  if (!workspaceOrigin) return undefined
  const href = productLink(`${workspaceOrigin}/`, 'comfy_menu_back_home')
  return () => window.location.assign(href)
}
