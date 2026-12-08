import { shallowRef } from 'vue'

export interface ProjectScope {
  readonly projectId: string
  readonly signal: AbortSignal
}

const selected = shallowRef<string | undefined>()
let selection = new AbortController()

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
