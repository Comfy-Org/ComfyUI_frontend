import { isStrictLoopbackHost, normalizeHost } from '@/utils/loopbackHost'

const COMFY_ORG_HOST = /\.comfy\.org$/

export function isHostWhitelisted(rawHost: string): boolean {
  return (
    isStrictLoopbackHost(rawHost) || COMFY_ORG_HOST.test(normalizeHost(rawHost))
  )
}
