/**
 * Tab State Management - Per-tab workflow pointers in sessionStorage.
 *
 * Uses api.clientId to scope pointers per browser tab.
 * Includes workspaceId for validation to prevent cross-workspace contamination.
 */

import type {
  ActivePathPointer,
  OpenPathsPointer,
} from '@/platform/workflow/persistence/base/draftTypes'
import {
  clearActivePath,
  readActivePath,
  readOpenPaths,
  writeActivePath,
  writeOpenPaths,
} from '@/platform/workflow/persistence/base/storageIO'
import { getWorkflowPersistenceScope } from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'

/**
 * Gets the current client ID for browser tab identification.
 * Falls back to initialClientId if clientId is not yet set.
 */
function getClientId(): string | null {
  return api.clientId ?? api.initialClientId ?? null
}

/**
 * Composable for managing per-tab workflow state in sessionStorage.
 */
export function useWorkflowTabState() {
  /**
   * Gets the active workflow path for the current tab.
   * Returns null if no pointer exists or workspaceId doesn't match.
   */
  function getActivePath(): string | null {
    const clientId = getClientId()
    const workspaceId = getWorkflowPersistenceScope()

    const pointer = readActivePath(clientId, workspaceId, api.initialClientId)
    return pointer?.path ?? null
  }

  /**
   * Sets the active workflow path for the current tab.
   */
  function setActivePath(path: string): void {
    const clientId = getClientId()
    const workspaceId = getWorkflowPersistenceScope()
    if (!clientId) return

    const pointer: ActivePathPointer = {
      workspaceId,
      path,
    }
    writeActivePath(clientId, pointer)
  }

  /** Forgets the active workflow, so nothing is restored on the next boot. */
  function clearActivePathPointer(): void {
    const clientId = getClientId()
    if (!clientId) return

    clearActivePath(clientId, getWorkflowPersistenceScope())
  }

  /**
   * Gets the open workflow paths for the current tab.
   * Returns null if no pointer exists or workspaceId doesn't match.
   */
  function getOpenPaths(): { paths: string[]; activeIndex: number } | null {
    const clientId = getClientId()
    const workspaceId = getWorkflowPersistenceScope()

    const pointer = readOpenPaths(clientId, workspaceId, api.initialClientId)
    if (!pointer) return null

    return { paths: pointer.paths, activeIndex: pointer.activeIndex }
  }

  function getOpenPathDraftKeys(): Record<string, string> | undefined {
    const clientId = getClientId()
    const workspaceId = getWorkflowPersistenceScope()
    return readOpenPaths(clientId, workspaceId, api.initialClientId)?.draftKeys
  }

  function setOpenPaths(
    paths: string[],
    activeIndex: number,
    draftKeys?: Record<string, string>,
  ): void {
    const clientId = getClientId()
    const workspaceId = getWorkflowPersistenceScope()
    if (!clientId) return

    const pointer: OpenPathsPointer = {
      workspaceId,
      paths,
      activeIndex,
      ...(draftKeys && Object.keys(draftKeys).length > 0 ? { draftKeys } : {}),
    }
    writeOpenPaths(clientId, pointer)
  }

  return {
    getActivePath,
    setActivePath,
    clearActivePathPointer,
    getOpenPaths,
    getOpenPathDraftKeys,
    setOpenPaths,
  }
}
