import { isPlainObject } from 'es-toolkit'

import { redactInviteToken, stripUrlQuery } from './telemetry'

const PII_KEYS = ['email', 'prompt', 'user_email', '$email'] as const

function stripPiiKeys(obj?: Record<string, unknown>): void {
  if (!obj) return
  for (const key of PII_KEYS) {
    delete obj[key]
  }
}

/**
 * PostHog before_send hook that strips PII from all three property bags
 * an event can carry: properties, $set, and $set_once.
 *
 * posthog.identify(id, { email }) lands in $set, not properties, so all
 * three bags must be sanitized.
 *
 * Ref: posthog.com/tutorials/web-redact-properties
 */
interface PostHogEventLike {
  properties?: Record<string, unknown>
  $set?: Record<string, unknown>
  $set_once?: Record<string, unknown>
}

export function createPostHogBeforeSend() {
  return function beforeSend<E extends PostHogEventLike>(
    event: E | null,
  ): E | null {
    if (!event) return null
    stripPiiKeys(event.properties)
    stripPiiKeys(event.$set)
    stripPiiKeys(event.$set_once)
    return event
  }
}

function stripUrlQueries(bag?: Record<string, unknown>): void {
  if (!bag) return
  for (const [key, value] of Object.entries(bag)) {
    if (typeof value === 'string' && /^https?:\/\//.test(value))
      bag[key] = stripUrlQuery(value)
  }
}

/**
 * PostHog before_send hook that drops the query and fragment from every URL
 * an event carries, such as `$current_url` on a pageview: a billing return
 * URL holds a payment client secret.
 */
export function createPostHogUrlQueryScrub() {
  return function beforeSend<E extends PostHogEventLike>(
    event: E | null,
  ): E | null {
    if (!event) return null
    stripUrlQueries(event.properties)
    stripUrlQueries(event.$set)
    stripUrlQueries(event.$set_once)
    return event
  }
}

/** Hides the workspace invite token in every URL or query string directly in the bag. */
export function redactInviteTokens(bag?: Record<string, unknown>): void {
  if (!bag) return
  for (const [key, value] of Object.entries(bag)) {
    if (typeof value === 'string') bag[key] = redactInviteToken(value)
  }
}

const NESTED_URL_BAG = /^(?:\$set|\$set_once|\$web_vitals_\w+_event)$/

function redactInviteTokenKeys(pointsByUrl: Record<string, unknown>) {
  const redacted: Record<string, unknown[]> = {}
  for (const [url, points] of Object.entries(pointsByUrl)) {
    const key = redactInviteToken(url)
    redacted[key] = (redacted[key] ?? []).concat(points)
  }
  return redacted
}

function redactNestedInviteTokens(properties?: Record<string, unknown>): void {
  if (!properties) return
  for (const [key, value] of Object.entries(properties)) {
    if (NESTED_URL_BAG.test(key) && isPlainObject(value))
      redactInviteTokens(value)
  }
  if (isPlainObject(properties.$heatmap_data))
    properties.$heatmap_data = redactInviteTokenKeys(properties.$heatmap_data)
}

/**
 * PostHog before_send hook that hides the workspace invite token in every URL
 * an event carries and keeps the rest of the query for reports that filter on it.
 */
export function createPostHogInviteTokenScrub() {
  return function beforeSend<E extends PostHogEventLike>(
    event: E | null,
  ): E | null {
    if (!event) return null
    redactInviteTokens(event.properties)
    redactNestedInviteTokens(event.properties)
    redactInviteTokens(event.$set)
    redactInviteTokens(event.$set_once)
    return event
  }
}
