import type { WorkspaceWithRole } from '@comfyorg/ingest-types'

export type WorkspaceIdentity = Pick<
  WorkspaceWithRole,
  'id' | 'name' | 'type' | 'role'
>

export type WorkspaceId = string

export type WorkspaceInviteId = string
