const HOST_WHITELIST: string[] = ['localhost']

export function normalizeHost(input: string): string {
  let h = (input || '').trim().toLowerCase()

  h = h.replace(/\.$/, '')

  const mBracket = h.match(/^\[([^\]]+)\]:(\d+)$/)
  if (mBracket) {
    h = mBracket[1]
  } else {
    const mPort = h.match(/^([^:]+):(\d+)$/)
    if (mPort) h = mPort[1]
  }

  h = h.replace(/^\[|\]$/g, '')

  return h
}

export function isLoopbackHost(rawHost: string): boolean {
  const host = normalizeHost(rawHost)
  return (
    isLocalhostLabel(host) ||
    isIPv4Loopback(host) ||
    isIPv6Loopback(host) ||
    isUnspecifiedAddress(host) ||
    isIPv4MappedLoopback(host)
  )
}

export function isHostWhitelisted(rawHost: string): boolean {
  const host = normalizeHost(rawHost)
  if (isLocalhostLabel(host)) return true
  if (isIPv4Loopback(host)) return true
  if (isIPv6Loopback(host)) return true
  if (isComfyOrgHost(host)) return true
  const normalizedList = HOST_WHITELIST.map(normalizeHost)
  return normalizedList.includes(host)
}

function isLocalhostLabel(h: string): boolean {
  return h === 'localhost' || h.endsWith('.localhost')
}

const IPV4_OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|0?\\d?\\d)'
const V4_LOOPBACK_RE = new RegExp(
  '^127\\.' + IPV4_OCTET + '\\.' + IPV4_OCTET + '\\.' + IPV4_OCTET + '$'
)

function isIPv4Loopback(h: string): boolean {
  return V4_LOOPBACK_RE.test(h)
}

const V6_FULL_LOOPBACK_RE = /^(?:0{1,4}:){7}0{0,3}1$/i

const MAX_ZERO_GROUPS_BESIDE_COMPRESSION = 6

const V6_ZERO_GROUPS_BEFORE_COMPRESSION = '((?:0{1,4}(?::0{1,4}){0,6})?)'
const V6_COLON_TERMINATED_ZERO_GROUPS_AFTER_COMPRESSION = '((?:0{1,4}:){0,6})'
const V6_FINAL_GROUP_EQUAL_TO_ONE = '0{0,3}1'
const V6_COMPRESSED_LOOPBACK_RE = new RegExp(
  `^${V6_ZERO_GROUPS_BEFORE_COMPRESSION}::${V6_COLON_TERMINATED_ZERO_GROUPS_AFTER_COMPRESSION}${V6_FINAL_GROUP_EQUAL_TO_ONE}$`,
  'i'
)

function isIPv6Loopback(h: string): boolean {
  if (V6_FULL_LOOPBACK_RE.test(h)) return true

  const m = h.match(V6_COMPRESSED_LOOPBACK_RE)
  if (!m) return false

  const leftCount = m[1] ? (m[1].match(/0{1,4}:/gi)?.length ?? 0) : 0
  const rightCount = m[2] ? (m[2].match(/0{1,4}:/gi)?.length ?? 0) : 0

  return leftCount + rightCount <= MAX_ZERO_GROUPS_BESIDE_COMPRESSION
}

function isUnspecifiedAddress(h: string): boolean {
  return h === '0.0.0.0' || h === '::'
}

const V6_MAPPED_HEX_RE = /^::ffff:([0-9a-f]{1,4}):[0-9a-f]{1,4}$/i
const V6_MAPPED_DOTTED_RE = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i

function isIPv4MappedLoopback(h: string): boolean {
  const hex = V6_MAPPED_HEX_RE.exec(h)
  if (hex) {
    const firstOctet = parseInt(hex[1], 16) >> 8
    return firstOctet === 127
  }
  const dotted = V6_MAPPED_DOTTED_RE.exec(h)
  return dotted ? isIPv4Loopback(dotted[1]) : false
}

const COMFY_ORG_HOST = /\.comfy\.org$/

function isComfyOrgHost(h: string): boolean {
  return COMFY_ORG_HOST.test(h)
}
