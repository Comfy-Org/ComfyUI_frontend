import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { z } from 'zod'

const STORAGE_KEY = 'Comfy.WebSession.InteractiveSignIn'
const MAX_AGE_MS = 2 * 60_000

const zMarker = z.object({ uid: z.string(), at: z.number() })

export function markInteractiveSignIn(uid: string): void {
  safeSessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ uid, at: Date.now() }),
  )
}

export function clearInteractiveSignIn(): void {
  safeSessionStorage.removeItem(STORAGE_KEY)
}

function readFreshMarker(): z.infer<typeof zMarker> | undefined {
  try {
    const raw = safeSessionStorage.getItem(STORAGE_KEY)
    if (raw === null) return undefined
    const marker = zMarker.safeParse(JSON.parse(raw))
    if (!marker.success) return undefined
    const age = Date.now() - marker.data.at
    return age >= 0 && age <= MAX_AGE_MS ? marker.data : undefined
  } catch {
    return undefined
  }
}

export function hasPendingInteractiveSignIn(): boolean {
  return readFreshMarker() !== undefined
}

/** Checks a fresh marker for this Firebase user. Recovery can keep it until confirmation. */
export function takeInteractiveSignIn(
  uid: string,
  { keepUntilConfirmed = false }: { keepUntilConfirmed?: boolean } = {},
): boolean {
  const marker = readFreshMarker()
  if (!keepUntilConfirmed) clearInteractiveSignIn()
  return marker?.uid === uid
}
