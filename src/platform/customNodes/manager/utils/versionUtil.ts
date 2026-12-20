import { isEmpty, isNil } from 'es-toolkit/compat'
import { clean, satisfies } from 'semver'

import config from '@/config'
import type {
  ConflictDetail,
  ConflictType,
} from '@/platform/customNodes/manager/types/conflictDetectionTypes'

function cleanVersion(version: string): string {
  return clean(version) || version
}

export function checkVersionCompatibility(
  type: ConflictType,
  currentVersion?: string,
  supportedVersion?: string,
): ConflictDetail | null {
  if (isNil(currentVersion) || isEmpty(currentVersion)) {
    return null
  }

  if (isNil(supportedVersion) || isEmpty(supportedVersion.trim())) {
    return null
  }

  const cleanCurrent = cleanVersion(currentVersion)

  let isCompatible: boolean
  try {
    isCompatible = satisfies(cleanCurrent, supportedVersion)
  } catch {
    return {
      type,
      current_value: currentVersion,
      required_value: supportedVersion,
    }
  }

  if (isCompatible) return null

  return {
    type,
    current_value: currentVersion,
    required_value: supportedVersion,
  }
}

export function getFrontendVersion(): string | undefined {
  return config.app_version || import.meta.env.VITE_APP_VERSION || undefined
}
