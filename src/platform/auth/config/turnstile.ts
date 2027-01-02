import {
  configValueOrDefault,
  useRemoteConfigStore,
} from '@/platform/remoteConfig/remoteConfigStore'

const TURNSTILE_ALWAYS_PASS_DEV_SITE_KEY = '1x00000000000000000000AA'

const PROD_TURNSTILE_SITE_KEY = '0x4AAAAAADnYZPVOpFCL_zeo'
const STAGING_TURNSTILE_SITE_KEY = '0x4AAAAAADnYY4_Q0qxHZ5a7'

export function getTurnstileSiteKey(): string {
  const isCloudBuild = __DISTRIBUTION__ === 'cloud'
  if (!isCloudBuild) {
    return import.meta.env.DEV ? TURNSTILE_ALWAYS_PASS_DEV_SITE_KEY : ''
  }

  return configValueOrDefault(
    useRemoteConfigStore().config,
    'turnstile_sitekey',
    __USE_PROD_CONFIG__ ? PROD_TURNSTILE_SITE_KEY : STAGING_TURNSTILE_SITE_KEY,
  )
}
