import { describe, expect, it } from 'vitest'

import {
  isRateLimitedUserFileLoad,
  rateLimitedLoadReporting,
  UserFileRequestError,
} from '@/platform/workflow/management/stores/userFileRequestError'

describe('rateLimitedLoadReporting', () => {
  it('keeps a load rate-limited after retries (429) out of Sentry', () => {
    const error = new UserFileRequestError('load', 429, 'Too Many Requests')

    expect(isRateLimitedUserFileLoad(error)).toBe(true)
    expect(rateLimitedLoadReporting(error)).toEqual({ sentryMode: 'never' })
  })

  it.for([
    {
      name: 'a 500 load',
      error: new UserFileRequestError('load', 500, 'Internal Server Error'),
    },
    {
      name: 'a 429 delete',
      error: new UserFileRequestError('delete', 429, 'Too Many Requests'),
    },
    { name: 'a plain error', error: new Error('offline') },
  ])('keeps $name on the default reporting', ({ error }) => {
    expect(isRateLimitedUserFileLoad(error)).toBe(false)
    expect(rateLimitedLoadReporting(error)).toEqual({})
  })
})
