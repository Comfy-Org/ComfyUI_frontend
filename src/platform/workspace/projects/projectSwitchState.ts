let switching = false
const unrecoveredDraftPaths = new Set<string>()

export function isProjectSwitching(): boolean {
  return switching
}

export function setProjectSwitching(active: boolean): void {
  switching = active
}

export function markUnrecoveredDraftPaths(
  scope: string,
  paths: Iterable<string>,
): void {
  for (const path of paths) unrecoveredDraftPaths.add(`${scope}:${path}`)
}

export function clearUnrecoveredDraftPath(scope: string, path: string): void {
  unrecoveredDraftPaths.delete(`${scope}:${path}`)
}

export function clearUnrecoveredDraftPaths(scope: string): void {
  const prefix = `${scope}:`
  for (const entry of unrecoveredDraftPaths) {
    if (entry.startsWith(prefix)) unrecoveredDraftPaths.delete(entry)
  }
}

export function clearAllUnrecoveredDraftPaths(): void {
  unrecoveredDraftPaths.clear()
}

export function isUnrecoveredDraftPath(scope: string, path: string): boolean {
  return unrecoveredDraftPaths.has(`${scope}:${path}`)
}

/** Clears marks for judged keys that recovered and marks those that failed. */
export function applyRecoveryMarks(
  scope: string,
  judgedKeys: Iterable<string>,
  failedKeys: ReadonlySet<string>,
): void {
  for (const key of judgedKeys) {
    if (!failedKeys.has(key)) clearUnrecoveredDraftPath(scope, key)
  }
  markUnrecoveredDraftPaths(scope, failedKeys)
}
