import type {
  ActivePathPointer,
  OpenPathsPointer
} from '@/platform/workflow/persistence/base/draftTypes'
import { getWorkspaceId } from '@/platform/workflow/persistence/base/storageKeys'
import {
  clearActivePath,
  readActivePath,
  readOpenPaths,
  writeActivePath,
  writeOpenPaths
} from '@/platform/workflow/persistence/base/storageIO'
import { api } from '@/scripts/api'

function getClientId(): string | null {
  return api.clientId ?? api.initialClientId ?? null
}

export function useWorkflowTabState() {
  function getActivePath(): string | null {
    const clientId = getClientId()
    const workspaceId = getWorkspaceId()

    const pointer = readActivePath(clientId, workspaceId, api.initialClientId)
    return pointer?.path ?? null
  }

  function setActivePath(path: string): void {
    const clientId = getClientId()
    const workspaceId = getWorkspaceId()
    if (!clientId) return

    const pointer: ActivePathPointer = {
      workspaceId,
      path
    }
    writeActivePath(clientId, pointer)
  }

  function clearActivePathPointer(): void {
    const clientId = getClientId()
    if (!clientId) return

    clearActivePath(clientId, getWorkspaceId())
  }

  function getOpenPaths(): { paths: string[]; activeIndex: number } | null {
    const clientId = getClientId()
    const workspaceId = getWorkspaceId()

    const pointer = readOpenPaths(clientId, workspaceId, api.initialClientId)
    if (!pointer) return null

    return { paths: pointer.paths, activeIndex: pointer.activeIndex }
  }

  function setOpenPaths(paths: string[], activeIndex: number): void {
    const clientId = getClientId()
    const workspaceId = getWorkspaceId()
    if (!clientId) return

    const pointer: OpenPathsPointer = {
      workspaceId,
      paths,
      activeIndex
    }
    writeOpenPaths(clientId, pointer)
  }

  return {
    getActivePath,
    setActivePath,
    clearActivePathPointer,
    getOpenPaths,
    setOpenPaths
  }
}
