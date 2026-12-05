let selected: string | undefined

export function selectedProjectId(): string | undefined {
  return selected
}

export function setSelectedProjectId(projectId: string | undefined): void {
  selected = projectId
}
