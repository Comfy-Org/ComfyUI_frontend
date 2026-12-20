import { groupBy, uniqBy } from 'es-toolkit/compat'

import { normalizePackId } from '@/platform/customNodes/manager/utils/packUtils'
import type {
  RegistryAccelerator,
  RegistryOS,
} from '@/platform/customNodes/manager/types/compatibility.types'
import type {
  ConflictDetail,
  ConflictDetectionResult,
  SystemEnvironment,
} from '@/platform/customNodes/manager/types/conflictDetectionTypes'
import {
  checkAcceleratorCompatibility,
  checkOSCompatibility,
} from '@/platform/customNodes/manager/utils/systemCompatibility'
import { checkVersionCompatibility } from '@/platform/customNodes/manager/utils/versionUtil'

export function createBannedConflict(
  isBanned?: boolean,
): ConflictDetail | null {
  if (isBanned === true) {
    return {
      type: 'banned',
      current_value: 'installed',
      required_value: 'not_banned',
    }
  }
  return null
}

export function createPendingConflict(
  isPending?: boolean,
): ConflictDetail | null {
  if (isPending === true) {
    return {
      type: 'pending',
      current_value: 'installed',
      required_value: 'not_pending',
    }
  }
  return null
}

export function deriveStatusFlags(status?: string): {
  isBanned: boolean
  isPending: boolean
} {
  return {
    isBanned:
      status === 'NodeStatusBanned' || status === 'NodeVersionStatusBanned',
    isPending: status === 'NodeVersionStatusPending',
  }
}

export interface CompatibilityInput {
  supported_os?: RegistryOS[]
  supported_accelerators?: RegistryAccelerator[]
  supported_comfyui_version?: string
  supported_comfyui_frontend_version?: string
  isBanned: boolean
  isPending: boolean
}

export function evaluateCompatibility(
  input: CompatibilityInput,
  env: SystemEnvironment,
): ConflictDetail[] {
  const conflicts: ConflictDetail[] = []

  const versionConflict = checkVersionCompatibility(
    'comfyui_version',
    env.comfyui_version,
    input.supported_comfyui_version,
  )
  if (versionConflict) conflicts.push(versionConflict)

  const frontendConflict = checkVersionCompatibility(
    'frontend_version',
    env.frontend_version,
    input.supported_comfyui_frontend_version,
  )
  if (frontendConflict) conflicts.push(frontendConflict)

  const osConflict = checkOSCompatibility(input.supported_os, env.os)
  if (osConflict) conflicts.push(osConflict)

  const acceleratorConflict = checkAcceleratorCompatibility(
    input.supported_accelerators,
    env.accelerator,
  )
  if (acceleratorConflict) conflicts.push(acceleratorConflict)

  const bannedConflict = createBannedConflict(input.isBanned)
  if (bannedConflict) conflicts.push(bannedConflict)

  const pendingConflict = createPendingConflict(input.isPending)
  if (pendingConflict) conflicts.push(pendingConflict)

  return conflicts
}

export function consolidateConflictsByPackage(
  conflicts: ConflictDetectionResult[],
): ConflictDetectionResult[] {
  const grouped = groupBy(conflicts, (conflict) =>
    normalizePackId(conflict.package_name),
  )

  return Object.entries(grouped).map(([packageName, packageConflicts]) => {
    const allConflicts = packageConflicts.flatMap((pc) => pc.conflicts)

    const uniqueConflicts = uniqBy(
      allConflicts,
      (conflict) =>
        `${conflict.type}|${conflict.current_value}|${conflict.required_value}`,
    )

    const baseItem = packageConflicts[0]
    return {
      ...baseItem,
      package_name: packageName,
      conflicts: uniqueConflicts,
      has_conflict: uniqueConflicts.length > 0,
      is_compatible: uniqueConflicts.length === 0,
    }
  })
}
