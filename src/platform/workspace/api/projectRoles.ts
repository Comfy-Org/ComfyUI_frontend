import type { ProjectRole } from '@comfyorg/ingest-types'

export const projectRoles = {
  viewer: 'runner',
  editor: 'builder',
  admin: 'project_admin'
} as const satisfies Record<string, ProjectRole>
