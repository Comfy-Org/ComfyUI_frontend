const REQUIRED_FLAG: Partial<Record<string, string>> = {
  asset_folders: 'asset_management',
  asset_search: 'asset_management',
}

function isRequiredByAnOverrideTurnedOn(
  flagKey: string,
  read: (flagKey: string) => unknown,
): boolean {
  return Object.entries(REQUIRED_FLAG).some(
    ([dependent, required]) => required === flagKey && read(dependent) === true,
  )
}

/**
 * The override for a flag, kept consistent with the flag it requires: an
 * override that turns the required flag off turns this one off too, and
 * turning this one on turns the required flag on unless it has its own override.
 */
export function resolveOverrideWithRequirements(
  flagKey: string,
  read: (flagKey: string) => unknown,
): unknown {
  const required = REQUIRED_FLAG[flagKey]
  const requiredOverride = required === undefined ? undefined : read(required)
  if (requiredOverride !== undefined && requiredOverride !== true) return false

  const own = read(flagKey)
  if (own !== undefined) return own
  return isRequiredByAnOverrideTurnedOn(flagKey, read) ? true : undefined
}
