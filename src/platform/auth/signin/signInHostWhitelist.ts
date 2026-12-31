import { isStrictLoopbackHost, normalizeHost } from '@/utils/loopbackHost'

const COMFY_ORG_HOST = /\.comfy\.org$/

/** Whether social sign-in may run on this host: a strict loopback or a comfy.org subdomain. */
export function isHostWhitelisted(rawHost: string): boolean {
  return (
    isStrictLoopbackHost(rawHost) || COMFY_ORG_HOST.test(normalizeHost(rawHost))
  )
}
