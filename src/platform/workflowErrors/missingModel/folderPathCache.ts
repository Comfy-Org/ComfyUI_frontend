import { reportError } from '@comfyorg/telemetry/reportError'
import { isEmpty } from 'es-toolkit/compat'

import { api } from '@/scripts/api'

type FolderPaths = Record<string, string[]>

let pending: Promise<FolderPaths | undefined> | undefined
let listening = false

function invalidate(): void {
  pending = undefined
}

export function loadFolderPathsOnce(): Promise<FolderPaths | undefined> {
  if (!listening) {
    listening = true
    api.addEventListener('reconnected', invalidate)
  }
  if (pending) return pending

  const request = api
    .getFolderPaths()
    .then((paths) => {
      if (isEmpty(paths) && pending === request) pending = undefined
      return paths
    })
    .catch((error: unknown) => {
      if (pending === request) pending = undefined
      reportError(error, {
        errorType: 'failure_loading_folder_paths',
        surface: 'platform',
      })
      return undefined
    })
  pending = request
  return request
}

export function resetFolderPathCache(): void {
  invalidate()
}
