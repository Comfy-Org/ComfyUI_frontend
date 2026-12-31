import type { ProjectPermissionLevel } from '@comfyorg/ingest-types'

type PermissionVerb = 'read' | 'write'
type PermissionScope = 'own' | 'all' | 'unrestricted'

interface ParsedPermissionLevel {
  verb: PermissionVerb
  scope: PermissionScope
}

const PARSED_LEVELS: Record<ProjectPermissionLevel, ParsedPermissionLevel> = {
  read: { verb: 'read', scope: 'unrestricted' },
  write: { verb: 'write', scope: 'unrestricted' },
  read_own: { verb: 'read', scope: 'own' },
  read_all: { verb: 'read', scope: 'all' },
  write_own: { verb: 'write', scope: 'own' },
  write_all: { verb: 'write', scope: 'all' },
}

/** Whether a granted permission level satisfies the required level (write >= read, all >= own; unqualified levels are unrestricted; unknown levels fail closed). */
export function satisfiesProjectPermission(
  actual: ProjectPermissionLevel | undefined,
  required: ProjectPermissionLevel,
): boolean {
  if (!actual) return false
  const granted = Object.hasOwn(PARSED_LEVELS, actual)
    ? PARSED_LEVELS[actual]
    : undefined
  const needed = Object.hasOwn(PARSED_LEVELS, required)
    ? PARSED_LEVELS[required]
    : undefined
  if (!granted || !needed) return false
  if (needed.verb === 'write' && granted.verb !== 'write') return false
  if (needed.scope === 'own') return true
  return granted.scope !== 'own'
}
