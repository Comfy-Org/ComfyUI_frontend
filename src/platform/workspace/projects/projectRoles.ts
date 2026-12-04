import type { ProjectRole } from '@comfyorg/ingest-types'

import { projectRoles } from '@/platform/workspace/api/__fixtures__/projects'

export const projectRoleOptions = [
  { key: 'admin', value: projectRoles.admin },
  { key: 'editor', value: projectRoles.editor },
  { key: 'viewer', value: projectRoles.viewer }
] as const satisfies { key: keyof typeof projectRoles; value: ProjectRole }[]

export const DEFAULT_PROJECT_ROLE: ProjectRole = projectRoles.viewer

export function toProjectRole(
  value: string | number | undefined
): ProjectRole | undefined {
  return projectRoleOptions.find((option) => option.value === value)?.value
}
