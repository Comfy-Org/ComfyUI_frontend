/** The backend family a RUM session reports under, as Datadog and backend engineers name it. */
export type DeployEnv = 'prod-v2' | 'stg-v2' | 'test-v2'

/** One RUM application for every Comfy web surface; each sets its own `service`. */
export const COMFY_RUM_APPLICATION = {
  clientToken: 'pub7704486e5b64eb4ff6f62891cda45559',
  applicationId: '041a9897-5516-4b1f-a245-1a9aa6895488',
  site: 'us5.datadoghq.com',
} as const

/** Session storage mechanisms that RUM tries in order. */
export const COMFY_RUM_SESSION_PERSISTENCE: (
  | 'cookie'
  | 'local-storage'
  | 'memory'
)[] = ['cookie', 'local-storage', 'memory']

export const DEFAULT_POSTHOG_API_HOST = 'https://t.comfy.org'

/** PostHog settings every Comfy web surface shares; each adds its own token, host and before_send. */
export const COMFY_POSTHOG_OPTIONS = {
  ui_host: 'https://us.posthog.com',
  autocapture: false,
  capture_pageview: 'history_change',
  capture_pageleave: false,
  persistence: 'localStorage+cookie',
  person_profiles: 'identified_only',
} as const

/**
 * Marks the console line a reporter writes for every report. RUM collects
 * `console.error` on its own, so `isRumErrorNoise` matches on this to drop the
 * untagged console copy of a failure RUM already received tagged.
 */
export const REPORTED_ERROR_PREFIX = '[Reported error]: '

const EXTENSION_ERROR_MESSAGES = [
  'Invalid call to runtime.sendMessage(). Tab not found.',
  '[messaging] In this JS context, only one listener can be setup for',
  "Failed to execute 'readText' on 'Clipboard': Document is not focused.",
]

const ERROR_MESSAGE_PREFIX =
  /^(?:Unhandled promise rejection:\s*)?(?:(?:NotAllowed)?Error:\s*)?$/

const RUM_NOISE_HOSTS = [
  'facebook.com',
  'px.ads.linkedin.com',
  'browser-intake-us5-datadoghq.com',
  'e2.sy-d.io',
  'google-analytics.com',
  'googletagmanager.com',
]

export function isThirdPartyErrorNoise(message?: string): boolean {
  if (!message) return false
  return EXTENSION_ERROR_MESSAGES.some((known) => {
    const index = message.indexOf(known)
    return index >= 0 && ERROR_MESSAGE_PREFIX.test(message.slice(0, index))
  })
}

/** An error no Comfy page raised or can act on. */
export function isRumErrorNoise(error: {
  readonly message: string
  readonly source?: string
}): boolean {
  const { message } = error
  if (error.source === 'console' && message.startsWith(REPORTED_ERROR_PREFIX))
    return true
  if (isThirdPartyErrorNoise(message)) return true
  if (message.startsWith('intervention:')) return true
  if (message.includes('ResizeObserver loop')) return true

  const isNetworkNoise =
    message.includes('csp_violation') || message.includes('Failed to fetch')
  return (
    isNetworkNoise && RUM_NOISE_HOSTS.some((host) => message.includes(host))
  )
}

/** Origin and path only: a query or fragment can carry a client secret or an email. */
export function stripUrlQuery(url: string): string {
  return url.replace(/[?#].*$/s, '')
}

const INVITE_NAME = Array.from('invite', (letter) => {
  const hex = letter.charCodeAt(0).toString(16).replace('e', '[eE]')
  return `(?:${letter}|%(?:25)*${hex})`
}).join('')
const EQUALS = '(?:=|%(?:25)*3[Dd])'
const PLAIN_START = `(?<plain>[?&]${INVITE_NAME}${EQUALS})`
const PLAIN_TOKEN = String.raw`[^&#\s]+`
const NESTED_START = `(?<nested>%(?<depth>(?:25)*)(?:3[Ff]|26)${INVITE_NAME}${EQUALS})`
const NESTED_END = String.raw`%(?!\k<depth>25)(?:25)*2[36]`
const NESTED_TOKEN = String.raw`(?:(?!${NESTED_END})[^&#\s])+`
const INVITE_PARAMETER = new RegExp(
  `${PLAIN_START}${PLAIN_TOKEN}|${NESTED_START}${NESTED_TOKEN}`,
  'g',
)

/**
 * Hides the invite token in `?invite=abc&x=1` and, at any encoding depth, in
 * `?previousFullPath=%2F%3Finvite%3Dabc%26x%3D1`; both keep the rest of the query.
 */
export function redactInviteToken(url: string): string {
  return url.replace(INVITE_PARAMETER, '$<plain>$<nested>[redacted]')
}

/** Hides the invite token in the path of every accept request, as in `/api/invites/abc/accept`. */
export function redactInvitePathToken(text: string): string {
  return text.replace(/(\/invites\/)[^/?#\s]+(?=\/accept)/g, '$1[redacted]')
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>()]*/g

const SENSITIVE_TEXT_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]'],
  [/\b(Bearer\s+)[\w.~+/-]+=*/gi, '$1[token]'],
  [/\b\w+_secret_\w+/g, '[token]'],
  // Anchored on the character before the address, so a long run of
  // address characters is scanned once instead of from every offset.
  [
    /(^|[^\w.%+-])[\w.%+-]+(?:@|%40)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi,
    '$1[email]',
  ],
]

/** Free text with every URL query, token, client secret and email taken out. */
export function redactSensitiveText(text: string): string {
  return SENSITIVE_TEXT_PATTERNS.reduce(
    (redacted, [pattern, replacement]) =>
      redacted.replace(pattern, replacement),
    text.replace(URL_PATTERN, stripUrlQuery),
  )
}
