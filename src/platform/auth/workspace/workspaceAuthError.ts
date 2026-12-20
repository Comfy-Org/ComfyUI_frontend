export class WorkspaceAuthError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message)
    this.name = 'WorkspaceAuthError'
  }
}

export function isWorkspaceSelectionDenied(code: string | undefined): boolean {
  return (
    code === 'ACCESS_DENIED' ||
    code === 'SSO_REQUIRED' ||
    code === 'WORKSPACE_NOT_FOUND'
  )
}
