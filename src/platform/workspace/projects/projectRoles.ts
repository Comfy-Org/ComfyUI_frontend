import type { ProjectRole } from '@comfyorg/ingest-types'

export const projectRoles = [
  'project_admin',
  'builder',
  'runner'
] as const satisfies ProjectRole[]

export const DEFAULT_PROJECT_ROLE: ProjectRole = 'runner'

export function toProjectRole(
  value: string | number | undefined
): ProjectRole | undefined {
  return projectRoles.find((role) => role === value)
}
