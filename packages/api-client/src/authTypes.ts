export type LoggedInAuthHeader = {
  Authorization: `Bearer ${string}`
}

export type ApiKeyAuthHeader = {
  'X-API-KEY': string
}

export type AuthHeader = LoggedInAuthHeader | ApiKeyAuthHeader

/**
 * `none` means no auth scheme was used at all, which covers both a non-cloud
 * distribution and a cloud request whose auth header was unavailable.
 */
export type AuthScheme = 'web-session' | 'cloud-auth-header' | 'none'

/** What credential a request carried, for telemetry; never the credential itself. */
export type AuthCredential = 'session-cookie' | 'bearer' | 'api-key' | 'none'

export type UserId = string

export interface AuthUserInfo {
  id: UserId
}
