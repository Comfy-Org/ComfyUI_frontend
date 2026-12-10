import {
  isWorkspaceId,
  withWorkspaceLink
} from '@comfyorg/account-core/workspaceLink'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { getComfyWorkspaceOrigin } from '@/config/comfyApi'
import { productLink } from '@/platform/links/productLink'

const WORKSPACE_LAUNCH_KEY = 'Comfy.WorkspaceLaunch'

export function rememberWorkspaceLaunch(): void {
  safeSessionStorage.setItem(WORKSPACE_LAUNCH_KEY, '1')
}

export function workspaceReturnHref(workspaceId: string | null): string | null {
  if (safeSessionStorage.getItem(WORKSPACE_LAUNCH_KEY) !== '1') return null
  const origin = getComfyWorkspaceOrigin()
  if (!origin) return null

  const home = new URL('/', origin)
  const destination =
    workspaceId && isWorkspaceId(workspaceId)
      ? withWorkspaceLink(home, workspaceId)
      : home
  return productLink(destination.href, 'workspace_return')
}
