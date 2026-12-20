import type { PopupRedirectResolver } from 'firebase/auth'
import { browserPopupRedirectResolver } from 'firebase/auth'

export interface PopupWatchCallbacks {
  readonly onAbandoned?: () => void
  readonly onResumed?: () => void
  readonly discardLateResult?: () => boolean
}

const CLOSED_POLL_MS = 100

interface AuthEventLike {
  readonly type?: unknown
  readonly eventId?: unknown
  readonly error?: unknown
}

interface AuthEventManagerLike {
  onEvent: (event: AuthEventLike) => boolean
}

interface ResolverInternals {
  _initialize(auth: unknown): Promise<unknown>
  _openPopup(
    auth: unknown,
    provider: unknown,
    authType: unknown,
    eventId?: string,
  ): Promise<unknown>
}

type ResolverClass = new () => ResolverInternals

interface WatchedAttempt {
  readonly callbacks: PopupWatchCallbacks
  abandoned: boolean
  eventId?: string
  poll?: ReturnType<typeof setInterval>
}

const attemptsByProvider = new WeakMap<object, WatchedAttempt>()
const attemptsByEventId = new Map<string, WatchedAttempt>()
const wrappedManagers = new WeakSet<object>()
const authsWithVisibleResults = new WeakSet<object>()
const ACKNOWLEDGED_WITHOUT_DELIVERY = true

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function isResolverClass(value: unknown): value is ResolverClass {
  if (typeof value !== 'function') return false
  const prototype: unknown = value.prototype
  return (
    typeof prototype === 'object' &&
    prototype !== null &&
    '_initialize' in prototype &&
    '_openPopup' in prototype
  )
}

function isEventManager(value: unknown): value is AuthEventManagerLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'onEvent' in value &&
    typeof value.onEvent === 'function'
  )
}

interface PopupWindowLike {
  readonly closed: unknown
}

function popupWindowOf(popup: unknown): PopupWindowLike | undefined {
  if (typeof popup !== 'object' || popup === null || !('window' in popup))
    return undefined
  const { window } = popup
  return typeof window === 'object' && window !== null && 'closed' in window
    ? window
    : undefined
}

function stopPolling(attempt: WatchedAttempt): void {
  clearInterval(attempt.poll)
  attempt.poll = undefined
}

function deliver(
  original: AuthEventManagerLike['onEvent'],
  event: AuthEventLike,
): boolean {
  const attempt =
    event.type === 'signInViaPopup' && typeof event.eventId === 'string'
      ? attemptsByEventId.get(event.eventId)
      : undefined
  if (!attempt) return original(event)
  stopPolling(attempt)
  const firebaseReportsOutcome = !attempt.abandoned || Boolean(event.error)
  if (firebaseReportsOutcome) return original(event)
  if (shouldDiscard(attempt)) return ACKNOWLEDGED_WITHOUT_DELIVERY
  attempt.abandoned = false
  tryNotifyResumed(attempt)
  return original(event)
}

function tryNotifyResumed(attempt: WatchedAttempt): boolean {
  try {
    attempt.callbacks.onResumed?.()
    return true
  } catch {
    return false
  }
}

function shouldDiscard(attempt: WatchedAttempt): boolean {
  try {
    return attempt.callbacks.discardLateResult?.() ?? false
  } catch {
    return true
  }
}

function watchWindow(
  attempt: WatchedAttempt,
  eventId: string,
  popup: PopupWindowLike,
): void {
  stopPolling(attempt)
  if (attempt.eventId) attemptsByEventId.delete(attempt.eventId)
  attempt.eventId = eventId
  attemptsByEventId.set(eventId, attempt)
  attempt.poll = setInterval(() => {
    if (popup.closed !== true) return
    stopPolling(attempt)
    attempt.abandoned = true
    attempt.callbacks.onAbandoned?.()
  }, CLOSED_POLL_MS)
}

function watchingResolver(Base: ResolverClass): ResolverClass {
  return class WatchingPopupRedirectResolver extends Base {
    override async _initialize(auth: unknown): Promise<unknown> {
      const manager = await super._initialize(auth)
      if (!isEventManager(manager)) return manager
      if (!wrappedManagers.has(manager)) {
        const original = manager.onEvent.bind(manager)
        manager.onEvent = (event) => deliver(original, event)
        wrappedManagers.add(manager)
      }
      if (isObject(auth)) authsWithVisibleResults.add(auth)
      return manager
    }

    override async _openPopup(
      auth: unknown,
      provider: unknown,
      authType: unknown,
      eventId?: string,
    ): Promise<unknown> {
      const popup = await super._openPopup(auth, provider, authType, eventId)
      const attempt = isObject(provider)
        ? attemptsByProvider.get(provider)
        : undefined
      const popupWindow = popupWindowOf(popup)
      const resultsVisible = isObject(auth) && authsWithVisibleResults.has(auth)
      if (attempt && resultsVisible && eventId && popupWindow)
        watchWindow(attempt, eventId, popupWindow)
      return popup
    }
  }
}

export const watchedPopupRedirectResolver: PopupRedirectResolver =
  isResolverClass(browserPopupRedirectResolver)
    ? watchingResolver(browserPopupRedirectResolver)
    : browserPopupRedirectResolver

export async function runWatchedPopup<T>(
  provider: object,
  signIn: () => Promise<T>,
  callbacks: PopupWatchCallbacks,
): Promise<T> {
  const attempt: WatchedAttempt = { callbacks, abandoned: false }
  attemptsByProvider.set(provider, attempt)
  try {
    return await signIn()
  } finally {
    stopPolling(attempt)
    attemptsByProvider.delete(provider)
    if (attempt.eventId) attemptsByEventId.delete(attempt.eventId)
  }
}
