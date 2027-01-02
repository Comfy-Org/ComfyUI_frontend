import { describe, expect, it } from 'vitest'

import {
  hasCompleteSentryUploadConfig,
  resolveSentryUploadConfig,
} from './sentryUploadConfig'

describe('resolveSentryUploadConfig', () => {
  it('uses one upload configuration for staging and production', () => {
    expect(
      resolveSentryUploadConfig({
        SENTRY_AUTH_TOKEN: 'token',
        SENTRY_ORG: 'comfy-org',
        SENTRY_PROJECT: 'cloud-frontend-staging',
        SENTRY_PROJECT_PROD: 'cloud-frontend-prod',
      }),
    ).toEqual({
      authToken: 'token',
      org: 'comfy-org',
      project: ['cloud-frontend-staging', 'cloud-frontend-prod'],
      release: { inject: false },
    })
  })

  it('names the release after the build commit so events and uploads match', () => {
    const sha = '5fccb3c898a7811a1ee7124db852a420471eec15'
    expect(
      resolveSentryUploadConfig(
        {
          SENTRY_AUTH_TOKEN: 'token',
          SENTRY_ORG: 'comfy-org',
          SENTRY_PROJECT: 'cloud-frontend-staging',
          SENTRY_PROJECT_PROD: 'cloud-frontend-prod',
        },
        sha,
      )?.release,
    ).toEqual({ name: sha, inject: false })
  })

  it.for(['', 'unknown'])(
    'leaves release naming to the plugin for a non-SHA commit %j',
    (commit) => {
      expect(
        resolveSentryUploadConfig(
          {
            SENTRY_AUTH_TOKEN: 'token',
            SENTRY_ORG: 'comfy-org',
            SENTRY_PROJECT: 'cloud-frontend-staging',
            SENTRY_PROJECT_PROD: 'cloud-frontend-prod',
          },
          commit,
        )?.release,
      ).toEqual({ inject: false })
    },
  )

  it('fails a partially configured upload instead of shipping unmapped assets', () => {
    expect(() =>
      resolveSentryUploadConfig({
        SENTRY_AUTH_TOKEN: 'token',
        SENTRY_ORG: 'comfy-org',
        SENTRY_PROJECT: 'cloud-frontend-staging',
      }),
    ).toThrow('missing SENTRY_PROJECT_PROD')
  })

  it('rejects one project used for staging and production', () => {
    expect(() =>
      resolveSentryUploadConfig({
        SENTRY_AUTH_TOKEN: 'token',
        SENTRY_ORG: 'comfy-org',
        SENTRY_PROJECT: 'cloud-frontend',
        SENTRY_PROJECT_PROD: 'cloud-frontend',
      }),
    ).toThrow('must name different projects')
  })

  it('does not require upload credentials when uploads are not configured', () => {
    expect(resolveSentryUploadConfig({})).toBeUndefined()
  })

  it('distinguishes complete configuration from partial configuration', () => {
    expect(
      hasCompleteSentryUploadConfig({
        SENTRY_AUTH_TOKEN: 'token',
        SENTRY_ORG: 'comfy-org',
        SENTRY_PROJECT: 'cloud-frontend-staging',
        SENTRY_PROJECT_PROD: 'cloud-frontend-prod',
      }),
    ).toBe(true)
    expect(hasCompleteSentryUploadConfig({ SENTRY_AUTH_TOKEN: 'token' })).toBe(
      false,
    )
  })
})
