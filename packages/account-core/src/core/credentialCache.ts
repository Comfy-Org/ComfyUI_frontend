import { z } from 'zod'

import { CredentialResponseSchema } from './exchange'
import type { AccountCredential } from './sessionContracts'

export interface CredentialStorage {
  read: () => string | null
  write: (value: string) => void
  clear: () => void
}

const TOKEN_THAT_CAN_AUTHORIZE = z.string().min(1)
const EXPIRY_THAT_CAN_LAPSE = z.number().finite()

const CachedCredentialSchema = CredentialResponseSchema.omit({
  expires_at: true,
  user_id: true,
}).extend({
  token: TOKEN_THAT_CAN_AUTHORIZE,
  expiresAt: EXPIRY_THAT_CAN_LAPSE,
  uid: z.string(),
  target: z.string().optional(),
})

interface CachedCredential {
  readonly credential: AccountCredential
  readonly target: string | undefined
}

function toCredential(
  data: z.infer<typeof CachedCredentialSchema>,
): AccountCredential {
  return {
    token: data.token,
    expiresAt: data.expiresAt,
    uid: data.uid,
    workspace: data.workspace,
    role: data.role,
    permissions: data.permissions,
  }
}

export function encodeCached(
  session: AccountCredential,
  target: string | undefined,
): string {
  return JSON.stringify({ ...session, target })
}

export function decodeCached(
  raw: string,
  uid: string,
): CachedCredential | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  const result = CachedCredentialSchema.safeParse(parsed)
  if (!result.success || result.data.uid !== uid) return undefined
  return { credential: toCredential(result.data), target: result.data.target }
}

export function decodeAdopted(message: unknown): AccountCredential | undefined {
  const parsed = CachedCredentialSchema.safeParse(message)
  return parsed.success ? toCredential(parsed.data) : undefined
}

interface CredentialCache {
  read: (uid: string) => CachedCredential | undefined
  write: (session: AccountCredential, target: string | undefined) => void
  clear: () => void
}

export const DEFAULT_FRESH_MARGIN_MS = 5 * 60 * 1000

export function isCredentialFresh(
  session: AccountCredential,
  now: number,
  freshMarginMs: number = DEFAULT_FRESH_MARGIN_MS,
): boolean {
  return session.expiresAt - now > freshMarginMs
}

interface CredentialCandidate {
  readonly credential: AccountCredential | undefined
  readonly target: string | undefined
}

export function selectFreshCredential(
  candidates: readonly (() => CredentialCandidate | undefined)[],
  uid: string,
  target: string | undefined,
  now: number,
  freshMarginMs: number,
): AccountCredential | undefined {
  for (const supply of candidates) {
    const candidate = supply()
    if (
      candidate?.credential?.uid === uid &&
      candidate.target === target &&
      isCredentialFresh(candidate.credential, now, freshMarginMs)
    ) {
      return candidate.credential
    }
  }
  return undefined
}

export function createCredentialCache(
  storage: CredentialStorage,
): CredentialCache {
  return {
    read(uid) {
      let raw: string | null
      try {
        raw = storage.read()
      } catch {
        return undefined
      }
      return raw === null ? undefined : decodeCached(raw, uid)
    },
    write(session, target) {
      try {
        storage.write(encodeCached(session, target))
      } catch {
        void 0
      }
    },
    clear() {
      try {
        storage.clear()
      } catch {
        void 0
      }
    },
  }
}
