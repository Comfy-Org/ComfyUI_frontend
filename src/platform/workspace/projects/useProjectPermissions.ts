import type {
  ProjectPermissionLevel,
  ProjectPermissions
} from '@comfyorg/ingest-types'
import { computed } from 'vue'

import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

export type ProjectPermissionResource = keyof ProjectPermissions

type PermissionVerb = 'read' | 'write'
type PermissionScope = 'own' | 'all' | 'none'

interface ParsedPermissionLevel {
  verb: PermissionVerb
  scope: PermissionScope
}

const PARSED_LEVELS: Record<ProjectPermissionLevel, ParsedPermissionLevel> = {
  read: { verb: 'read', scope: 'none' },
  write: { verb: 'write', scope: 'none' },
  read_own: { verb: 'read', scope: 'own' },
  read_all: { verb: 'read', scope: 'all' },
  write_own: { verb: 'write', scope: 'own' },
  write_all: { verb: 'write', scope: 'all' }
}

/** Whether a granted permission level satisfies the required level (write >= read, all >= own). */
export function satisfiesProjectPermission(
  actual: ProjectPermissionLevel | undefined,
  required: ProjectPermissionLevel
): boolean {
  if (!actual) return false
  const granted = PARSED_LEVELS[actual]
  const needed = PARSED_LEVELS[required]
  if (needed.verb === 'write' && granted.verb !== 'write') return false
  if (needed.scope === 'own') return true
  return granted.scope !== 'own'
}

/** Reactive permission check for the selected project; `can()` returns true when no project permissions are loaded. */
export function useProjectPermissions() {
  const projectsStore = useProjectsStore()

  const permissions = computed<ProjectPermissions | undefined>(() =>
    projectsStore.available
      ? projectsStore.selectedProject?.permissions
      : undefined
  )

  function can(
    resource: ProjectPermissionResource,
    required: ProjectPermissionLevel
  ): boolean {
    if (!permissions.value) return true
    return satisfiesProjectPermission(permissions.value[resource], required)
  }

  return {
    permissions,
    can
  }
}
