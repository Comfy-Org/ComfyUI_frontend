import { shallowRef } from 'vue'

export interface ProjectScope {
  readonly projectId: string
  readonly signal: AbortSignal
}

const PROJECT_CHANGED = 'The selected project changed'

/** The abort reason for requests cut off because the user switched project. */
export function projectChangedAbort(): DOMException {
  return new DOMException(PROJECT_CHANGED, 'AbortError')
}

export function isAbortError(error: unknown): error is DOMException {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function isProjectChangedAbort(error: unknown): boolean {
  return isAbortError(error) && error.message === PROJECT_CHANGED
}

const selected = shallowRef<string | undefined>()
let selection = new AbortController()
const notFoundListeners = new Set<(projectId: string) => void>()

export function currentProjectId(): string | undefined {
  return selected.value
}

export function currentProjectScope(): ProjectScope | undefined {
  const projectId = selected.value
  return projectId ? { projectId, signal: selection.signal } : undefined
}

export function setSelectedProjectId(projectId: string | undefined): void {
  if (projectId === selected.value) return
  selection.abort(projectChangedAbort())
  selection = new AbortController()
  selected.value = projectId
}

export function onProjectNotFound(
  listener: (projectId: string) => void,
): () => void {
  notFoundListeners.add(listener)
  return () => {
    notFoundListeners.delete(listener)
  }
}

export function notifyProjectNotFound(projectId: string): void {
  if (projectId !== selected.value) return
  for (const listener of notFoundListeners) {
    listener(projectId)
  }
}
