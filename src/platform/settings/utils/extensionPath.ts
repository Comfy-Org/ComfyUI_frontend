import { reportError } from '@comfyorg/telemetry/reportError'

const CONTENT_SCOPE = /@v1-[0-9a-f]{32}$/i
const RELEASE_SCOPE =
  /@w-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function canonicalExtensionPackPath(
  pathname: string,
): string | undefined {
  const packSegment = pathname.match(/^\/extensions\/([^/]+)\//)?.[1]
  if (!packSegment) return undefined

  let canonicalPack = packSegment
  for (;;) {
    const next = canonicalPack
      .replace(CONTENT_SCOPE, '')
      .replace(RELEASE_SCOPE, '')
    if (next === canonicalPack) break
    canonicalPack = next
  }
  return canonicalPack ? `/extensions/${canonicalPack}/` : undefined
}

export function extensionNameFromPath(path: string): string {
  const encodedName = path.split('/').filter(Boolean).at(-1) ?? path
  try {
    return decodeURIComponent(encodedName)
  } catch {
    return encodedName
  }
}

export function normalizeDisabledExtensionPaths(value: unknown): string[] {
  return [
    ...new Set(
      validateDisabledExtensionPaths(value).map(
        (path) => canonicalExtensionPackPath(path) ?? path,
      ),
    ),
  ]
}

/** Validates persisted values without discarding rollback-compatible aliases. */
export function validateDisabledExtensionPaths(value: unknown): string[] {
  if (value === undefined) return []
  if (
    Array.isArray(value) &&
    value.every((path): path is string => typeof path === 'string')
  ) {
    return [...new Set(value)]
  }

  reportError(
    new TypeError('Disabled extension paths must be an array of strings'),
    {
      errorType: 'invalid_extension_path_setting',
      surface: 'platform',
      level: 'warning',
    },
  )
  return []
}
