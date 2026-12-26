import { describe, expect, it } from 'vitest'

import { skillFetchReporting, skillPacksReporting } from './skillPacksReporting'
import { SkillPacksApiError } from './skillsApi'

describe('skillPacksReporting', () => {
  it('keeps a 401 (ended or not yet established session) out of Sentry', () => {
    expect(
      skillPacksReporting(
        new SkillPacksApiError('invalid session cookie', 401),
      ),
    ).toEqual({ sentryMode: 'never' })
  })

  it('keeps a local loopback-only refusal out of Sentry', () => {
    expect(
      skillPacksReporting(
        new SkillPacksApiError('Open 127.0.0.1', 403, 'agent_loopback_only'),
      ),
    ).toEqual({ sentryMode: 'never' })
  })

  it('keeps a cookie-only refusal (no X-Comfy-Client) out of Sentry', () => {
    expect(
      skillPacksReporting(
        new SkillPacksApiError(
          'Session requests to the API must send X-Comfy-Client',
          403,
          'origin_not_allowed',
        ),
      ),
    ).toEqual({ sentryMode: 'never' })
  })

  it('keeps an account scheduled for deletion out of Sentry', () => {
    expect(
      skillPacksReporting(
        new SkillPacksApiError('Account has been scheduled for deletion', 403),
      ),
    ).toEqual({ sentryMode: 'never' })
  })

  it.for([
    { name: 'a 403', error: new SkillPacksApiError('forbidden', 403) },
    {
      name: 'a real Origin refusal',
      error: new SkillPacksApiError(
        'This origin may not use the session',
        403,
        'origin_not_allowed',
      ),
    },
    {
      name: 'the client-header message without its code',
      error: new SkillPacksApiError(
        'Session requests to the API must send X-Comfy-Client',
        403,
      ),
    },
    {
      name: 'the deletion message on a non-403',
      error: new SkillPacksApiError(
        'Account has been scheduled for deletion',
        500,
      ),
    },
    { name: 'a 429', error: new SkillPacksApiError('HTTP 429', 429) },
    { name: 'a 500', error: new SkillPacksApiError('boom', 500) },
    { name: 'a plain error', error: new Error('network down') },
    { name: 'a non-error', error: 'invalid session cookie' },
  ])('leaves $name on the default reporting', ({ error }) => {
    expect(skillPacksReporting(error)).toEqual({})
  })
})

describe('skillFetchReporting', () => {
  it('keeps a 429 (cloud rate limit after the fetch retries) out of Sentry', () => {
    expect(
      skillFetchReporting(new SkillPacksApiError('HTTP 429', 429)),
    ).toEqual({ sentryMode: 'never' })
  })

  it.for([
    {
      name: 'a 401',
      error: new SkillPacksApiError('ended', 401),
      expected: { sentryMode: 'never' },
    },
    { name: 'a 500', error: new SkillPacksApiError('boom', 500), expected: {} },
  ])('defers $name to skillPacksReporting', ({ error, expected }) => {
    expect(skillFetchReporting(error)).toEqual(expected)
  })
})
