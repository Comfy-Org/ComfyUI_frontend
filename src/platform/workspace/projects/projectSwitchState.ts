let switching = false

export function isProjectSwitching(): boolean {
  return switching
}

export function setProjectSwitching(active: boolean): void {
  switching = active
}
