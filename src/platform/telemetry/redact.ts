import { escapeRegExp } from 'es-toolkit'

const MAX_REDACTION_DEPTH = 12
const DEPTH_LIMIT_REDACTED = '[redacted at depth limit]'
const SECRET_KEY_PATTERN =
  /(token|secret|password|passwd|credential|api[-_]?key|auth|bearer|session|cookie|private)/i
export const REDACTED = '[redacted by the debug report]'
export function sanitizeSecrets(value: unknown): unknown {
  return sanitizeReportValue(value, 0)
}

function sanitizeReportValue(value: unknown, depth: number): unknown {
  if (depth > MAX_REDACTION_DEPTH) return DEPTH_LIMIT_REDACTED
  if (typeof value === 'string') return sanitizePrivateValue(value)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeReportValue(item, depth + 1))
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [
      key,
      SECRET_KEY_PATTERN.test(key)
        ? REDACTED
        : sanitizeReportValue(nested, depth + 1)
    ])
  )
}

const PRIVATE_VALUE_PATTERN =
  /(^|=)(\/|~|[A-Za-z]:[\\/]|\\\\|\.{1,2}[\\/])|:\/\//
const BEARER_VALUE_PATTERN = /^(\s*bearer\s+)\S+\s*$/i
const SECRET_VALUE_PATTERN = new RegExp(
  String.raw`((?:["']?)(?:token|secret|password|passwd|credential|api[-_]?key|authorization|auth|bearer|session|cookie|private)(?:["']?)\s*[:=]\s*)(?:(?:bearer|basic)\s+)?(?:(['"])(?:\\[\s\S]|(?!\2)[^\\])*(?:\2|\\?(?![\s\S]))|${escapeRegExp(REDACTED)}|[^\s,;'"][^\s,;]*)`,
  'gi'
)
function sanitizePrivateValue(value: string): string {
  if (PRIVATE_VALUE_PATTERN.test(value)) return REDACTED
  return sanitizeSecretAssignments(value)
}

function sanitizeSecretAssignments(value: string): string {
  return value
    .replace(BEARER_VALUE_PATTERN, `$1${REDACTED}`)
    .replace(
      SECRET_VALUE_PATTERN,
      (_match, prefix: string, quote: string | undefined) =>
        `${prefix}${quote ?? ''}${REDACTED}${quote ?? ''}`
    )
}
const PRIVATE_DIAGNOSTIC_URL = /\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi
const AUTH_SCHEME_TOKEN = /\b(?:Bearer|Basic|Token)\s+[\w.~+/=-]{8,}/gi
const DIAGNOSTIC_SECRET_OR_PRIVATE_SPAN = new RegExp(
  `${SECRET_VALUE_PATTERN.source}|${PRIVATE_DIAGNOSTIC_URL.source}|${AUTH_SCHEME_TOKEN.source}`,
  'gi'
)
const PRIVATE_DIAGNOSTIC_PATH =
  /(["'])(?:\/|~[\\/]|[a-z]:[\\/]|\\\\|\.{1,2}[\\/])[^\r\n]*?\1|(^|[\s(=])(?:\/|~[\\/]|[a-z]:[\\/]|\\\\|\.{1,2}[\\/])(?:[^:\r\n"'<>),]+(?=:[ \t])|[^\s"'<>),]+)/gim

export function sanitizeDiagnosticText(value: string): string {
  return value
    .replace(BEARER_VALUE_PATTERN, `$1${REDACTED}`)
    .replace(
      DIAGNOSTIC_SECRET_OR_PRIVATE_SPAN,
      (_match, prefix: string | undefined, quote: string | undefined) =>
        prefix ? `${prefix}${quote ?? ''}${REDACTED}${quote ?? ''}` : REDACTED
    )
    .replace(
      PRIVATE_DIAGNOSTIC_PATH,
      (_match, quote: string | undefined, prefix: string | undefined) =>
        quote ? `${quote}${REDACTED}${quote}` : `${prefix ?? ''}${REDACTED}`
    )
}

export function sanitizeArgv(argv: readonly string[]): string {
  const parts: string[] = []
  let flagWantsSecretValue = false
  for (const arg of argv) {
    if (flagWantsSecretValue) {
      parts.push(REDACTED)
      flagWantsSecretValue = false
      continue
    }
    flagWantsSecretValue = false
    if (!arg.startsWith('-')) {
      parts.push(sanitizePrivateValue(arg))
      continue
    }
    const eq = arg.indexOf('=')
    const flag = eq === -1 ? arg : arg.slice(0, eq)
    const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1)
    if (inlineValue !== undefined) {
      const secret =
        SECRET_KEY_PATTERN.test(flag) || PRIVATE_VALUE_PATTERN.test(inlineValue)
      parts.push(secret ? `${flag}=${REDACTED}` : arg)
      flagWantsSecretValue = false
      continue
    }
    parts.push(arg)
    flagWantsSecretValue = SECRET_KEY_PATTERN.test(flag)
  }
  return parts.join(' ')
}
