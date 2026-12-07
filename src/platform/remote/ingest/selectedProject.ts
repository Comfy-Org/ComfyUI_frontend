let selected: string | undefined
let selection = new AbortController()

export function currentProjectId(): string | undefined {
  return selected
}

export function selectionSignal(): AbortSignal {
  return selection.signal
}

export function setSelectedProjectId(projectId: string | undefined): void {
  if (projectId === selected) return
  selection.abort(
    new DOMException(
      'The project changed before the request was sent',
      'AbortError'
    )
  )
  selection = new AbortController()
  selected = projectId
}
