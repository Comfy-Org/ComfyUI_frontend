import type { ProjectRole } from '@comfyorg/ingest-types'

// The only place project role values appear; a backend rename is one edit here.
export const projectRoles = {
  viewer: 'runner',
  editor: 'builder',
  admin: 'project_admin'
} as const satisfies Record<string, ProjectRole>
