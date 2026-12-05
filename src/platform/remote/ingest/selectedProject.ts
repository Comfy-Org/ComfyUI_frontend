let selected: string | undefined

export function currentProjectId(): string | undefined {
  return selected
}

export function setSelectedProjectId(projectId: string | undefined): void {
  selected = projectId
}
