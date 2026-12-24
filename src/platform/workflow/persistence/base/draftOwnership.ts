import { z } from 'zod'

import { safeLocalStorage } from '@/base/storage/safeStorage'

import type { DraftEntryMeta } from './draftTypes'
import { StorageKeys } from './storageKeys'

/** One small independent registration per allocation. Index snapshots cannot
 * roll back ownership. Ordinary edits leave the registration unchanged. */
const registrationSchema = z.object({
  isTemporary: z.boolean(),
  generation: z.string().min(1),
  path: z.string().min(1),
  name: z.string(),
  updatedAt: z.number(),
  payloadUpdatedAt: z.number(),
})
type Registration = z.infer<typeof registrationSchema>

function keyFor(scope: string, slot: string) {
  return (
    StorageKeys.prefixes.draftOwner + scope + ':' + encodeURIComponent(slot)
  )
}

/** undefined indicates failed or malformed storage, null a definite miss. */
export function readRegistration(
  scope: string,
  slot: string,
): Registration | null | undefined {
  const result = safeLocalStorage.read(keyFor(scope, slot))
  if (!result.ok) return undefined
  if (result.value === null) return null
  try {
    return registrationSchema.safeParse(JSON.parse(result.value)).data
  } catch {
    return undefined
  }
}

export function forgetRegistration(
  scope: string,
  slot: string,
  generation: string,
): boolean {
  const current = readRegistration(scope, slot)
  if (current === undefined) return false
  return (
    current?.generation !== generation ||
    safeLocalStorage.remove(keyFor(scope, slot)).ok
  )
}

/** Publish ownership before the index. Roll back only our own registration. */
export function publishRegistration(
  scope: string,
  slot: string,
  entry: DraftEntryMeta,
  publish: () => boolean,
): boolean {
  const { generation, path, name, updatedAt } = entry
  if (!generation) return publish()
  const key = keyFor(scope, slot)
  const before = safeLocalStorage.read(key)
  if (!before.ok) return false
  const raw = JSON.stringify({
    generation,
    path,
    name,
    updatedAt,
    isTemporary: entry.isTemporary,
    payloadUpdatedAt: entry.payloadUpdatedAt ?? updatedAt,
  })
  if (safeLocalStorage.write(key, raw).result !== 'ok') return false
  let committed = false
  try {
    committed = publish()
    return committed
  } finally {
    if (!committed && safeLocalStorage.getItem(key) === raw) {
      if (before.value === null) safeLocalStorage.removeItem(key)
      else safeLocalStorage.write(key, before.value)
    }
  }
}

/** Only cold initialization and explicit deletion of a missing path enumerate
 * registrations. A path hash cannot identify a draft after it moves. */
export function* registeredSlots(scope: string) {
  const prefix = StorageKeys.prefixes.draftOwner + scope + ':'
  for (const key of safeLocalStorage.keys()) {
    if (!key.startsWith(prefix)) continue
    const slot = key.slice(prefix.length)
    if (slot.includes(':')) continue
    try {
      yield decodeURIComponent(slot)
    } catch {
      continue
    }
  }
}
