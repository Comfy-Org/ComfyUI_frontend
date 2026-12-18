import {
  cloudBaseUrlFor,
  currentHostname,
  resolveBillingWebEnv,
  resolveDeployedBillingWebEnv
} from '@/config/env'
import type { BillingWebEnv } from '@/config/env'

describe('billing web environment', () => {
  it.for([
    ['production', 'https://cloud.comfy.org'],
    ['staging', 'https://stagingcloud.comfy.org'],
    ['test', 'https://testcloud.comfy.org']
  ] as const)('sends %s at %s', ([env, cloudBaseUrl]) => {
    expect(cloudBaseUrlFor(env)).toBe(cloudBaseUrl)
  })

  it.for([
    ['production', 'production'],
    ['staging', 'staging'],
    ['test', 'test'],
    ['prod', 'test'],
    ['Production', 'test'],
    ['', 'test'],
    [undefined, 'test']
  ] as [string | undefined, BillingWebEnv][])(
    'resolves %s to the %s family',
    ([value, expected]) => {
      expect(resolveBillingWebEnv(value)).toBe(expected)
    }
  )
})

describe('deployed environment resolution', () => {
  it.for([
    ['billing.comfy.org', 'production'],
    ['stagingbilling.comfy.org', 'staging'],
    ['testbilling.comfy.org', 'test']
  ] as [string, BillingWebEnv][])(
    'resolves %s with no override to %s',
    ([hostname, expected]) => {
      expect(resolveDeployedBillingWebEnv(undefined, hostname)).toBe(expected)
    }
  )

  it('lets an explicit override win over the production host', () => {
    expect(resolveDeployedBillingWebEnv('test', 'billing.comfy.org')).toBe(
      'test'
    )
  })

  it('lets an explicit override win over a non-production host', () => {
    expect(
      resolveDeployedBillingWebEnv('production', 'testcloud.comfy.org')
    ).toBe('production')
  })

  it('keeps the SB 122 billing host on its isolated test backend', async () => {
    vi.stubGlobal('location', { hostname: 'sb122-tax-billing.comfy.org' })
    vi.stubEnv('VITE_BILLING_ENV', 'production')
    vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_shared')
    vi.resetModules()
    try {
      const config = await import('@/config/env')
      expect(config.BILLING_WEB_ENV).toBe('test')
      expect(
        config.resolveHostEnv('sb122-tax-billing.comfy.org')
      ).toBeUndefined()
      expect(config.CLOUD_BASE_URL).toBe('https://pr-22415.testenvs.comfy.org')
      expect(config.STRIPE_PUBLISHABLE_KEY).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('keeps lookalike hosts on the normal test backend', () => {
    expect(
      cloudBaseUrlFor('test', 'sb122-tax-billing.comfy.org.example.org')
    ).toBe('https://testcloud.comfy.org')
  })

  it('falls through an unrecognised override on a non-production host', () => {
    expect(resolveDeployedBillingWebEnv('prod', 'testcloud.comfy.org')).toBe(
      'test'
    )
  })

  it.for([
    'billing.comfy.org.evil.com',
    'evil-billing.comfy.org',
    'notbilling.comfy.org',
    'stagingbilling.comfy.org.evil.com',
    'testbilling.comfy.org.evil.com'
  ])('does not treat %s as a known host', (hostname) => {
    expect(resolveDeployedBillingWebEnv(undefined, hostname)).toBe('test')
  })

  it('resolves the default when no hostname is available', () => {
    expect(resolveDeployedBillingWebEnv(undefined, undefined)).toBe('test')
  })

  it('reads location.hostname without throwing when location is unusable', () => {
    vi.stubGlobal('location', undefined)
    expect(currentHostname()).toBeUndefined()
  })
})
