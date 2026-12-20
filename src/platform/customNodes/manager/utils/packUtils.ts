import { mapKeys } from 'es-toolkit/compat'

export function normalizePackId(packId: string): string {
  return packId.split('@')[0]
}

export function normalizePackKeys<T>(
  packs: Record<string, T>,
): Record<string, T> {
  return mapKeys(packs, (_value, key) => normalizePackId(key))
}

export function extractCustomNodeName(
  pythonModule: string | undefined,
): string | null {
  const modules = pythonModule?.split('.') || []
  if (modules.length >= 2 && modules[0] === 'custom_nodes') {
    return normalizePackId(modules[1])
  }
  return null
}
