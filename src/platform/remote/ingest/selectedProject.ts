import { shallowRef } from 'vue'

export interface ProjectScope {
  readonly projectId: string
  readonly signal: AbortSignal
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
  selection.abort(
    new DOMException('The selected project changed', 'AbortError')
  )
  selection = new AbortController()
  selected.value = projectId
}

export function onProjectNotFound(
  listener: (projectId: string) => void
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
