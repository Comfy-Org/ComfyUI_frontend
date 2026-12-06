import { describe, expect, it } from 'vitest'

import { EXCHANGE_URL, memoryStorage } from './__fixtures__/sessionFakes'
import type { AccountIdentity } from './identity'
import { brandIdentity, identityBrand } from './identity'
import { createSessionClient } from './session'

describe('identity brand', () => {
  it('an unbranded port is a compile error, createSessionClient refuses one, and brandIdentity stamps the brand without mutating its input', () => {
    const unbrandedPort = { onUserChanged: () => () => undefined }
    // @ts-expect-error
    const unbranded: AccountIdentity = unbrandedPort
    const branded: AccountIdentity = brandIdentity(unbrandedPort)
    const client = createSessionClient(
      { exchangeUrl: EXCHANGE_URL, storage: memoryStorage() },
      // @ts-expect-error
      unbrandedPort
    )
    client.dispose()

    expect(branded[identityBrand]).toBe(true)
    expect(branded.onUserChanged).toBe(unbrandedPort.onUserChanged)
    expect(identityBrand in unbranded).toBe(false)
  })
})
