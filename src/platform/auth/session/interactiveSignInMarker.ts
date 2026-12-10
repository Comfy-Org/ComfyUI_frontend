import { z } from 'zod'

import { safeSessionStorage } from '@/base/storage/safeStorage'

const STORAGE_KEY = 'Comfy.WebSession.InteractiveSignIn'
const MAX_AGE_MS = 2 * 60_000

const zMarker = z.object({ uid: z.string(), at: z.number() })

export function markInteractiveSignIn(uid: string): void {
  safeSessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ uid, at: Date.now() })
  )
}

export function clearInteractiveSignIn(): void {
  safeSessionStorage.removeItem(STORAGE_KEY)
}

/** Checks a fresh marker for this Firebase user. Recovery can keep it until confirmation. */
export function takeInteractiveSignIn(
  uid: string,
  { keepUntilConfirmed = false }: { keepUntilConfirmed?: boolean } = {}
): boolean {
  let json: unknown
  try {
    const raw = safeSessionStorage.getItem(STORAGE_KEY)
    if (!keepUntilConfirmed) clearInteractiveSignIn()
    if (raw === null) return false
    json = JSON.parse(raw)
  } catch {
    return false
  }
  const marker = zMarker.safeParse(json)
  return (
    marker.success &&
    marker.data.uid === uid &&
    Date.now() - marker.data.at >= 0 &&
    Date.now() - marker.data.at <= MAX_AGE_MS
  )
}
