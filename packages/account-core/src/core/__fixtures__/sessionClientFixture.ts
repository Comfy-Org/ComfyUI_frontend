import type { AccountIdentity, SessionClientOptions } from '#/core/session'
import { createSessionClient } from '#/core/session'

import { EXCHANGE_URL, memoryStorage } from './sessionFakes'

export function makeClient(
  overrides: Partial<SessionClientOptions> = {},
  identity?: AccountIdentity,
) {
  const storage = memoryStorage()
  const client = createSessionClient(
    { exchangeUrl: EXCHANGE_URL, storage, ...overrides },
    identity,
  )
  return { client, storage }
}
