import type {
  LocalHandoffDestination,
  PlatformHandoffDestination,
} from '@comfyorg/account-core/billing'
import {
  combineAbortSignals,
  createTimeoutSignal,
} from '@comfyorg/api-client/abortSignal'
import type { BillingHandoffCreateRequest } from '@comfyorg/ingest-types'
import {
  zBillingHandoffCreateResponse,
  zErrorResponse,
} from '@comfyorg/ingest-types/zod'
import { parseUrl } from '@comfyorg/shared-frontend-utils/urlSafety'
import { useTelemetry } from '@comfyorg/telemetry'
import { watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { getComfyCloudBaseUrl } from '@/config/comfyApi'
import { i18n, t } from '@/i18n'
import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import {
  desktopHostUser,
  issueDesktopHostBillingHandoff,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { refreshBillingAccount } from '@/platform/billing/billingAccountRefresh'
import type { BillingTab } from '@/platform/billing/billingTab'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { localSurface } from '@/platform/billing/localBillingWebEnabled'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { createJourneyId } from '@/platform/billing/utils/checkoutJourney'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { tagPlatformUrl } from '@/platform/workspace/utils/platformLink'

const ISSUE_TIMEOUT_MS = 15_000

/** The billing flow billing-web opens after the exchange, or Platform's billing page, which takes none. */
export type BillingHandoffRequest =
  | {
      readonly intent: 'top-up'
      readonly amountCents: number
      readonly autoTopUp?: BillingHandoffCreateRequest['auto_top_up']
    }
  | { readonly intent: 'subscription' }
  | {
      readonly receiver: 'platform'
      readonly target: PlatformHandoffDestination['target']
    }

type HandoffIssue =
  | { readonly kind: 'issued'; readonly entryUrl: string }
  | { readonly kind: 'sign_in_again' }
  | {
      readonly kind: 'refused'
      readonly message: string | undefined
      readonly code: string | undefined
    }

export type BillingHandoffResult =
  | { readonly status: 'ok'; readonly url: string }
  | { readonly status: 'error'; readonly message: string | undefined }

interface HandoffScope {
  readonly userId: string
  readonly workspaceId: string
  readonly cloudBaseUrl: string
}

const UNEXPLAINED_REFUSAL: HandoffIssue = {
  kind: 'refused',
  message: undefined,
  code: undefined,
}

async function refusal(response: Response): Promise<HandoffIssue> {
  const body = zErrorResponse.safeParse(await response.json().catch(() => null))
  return body.success
    ? { kind: 'refused', message: body.data.message, code: body.data.code }
    : UNEXPLAINED_REFUSAL
}

function issueBody(
  workspaceId: string,
  request: BillingHandoffRequest,
): BillingHandoffCreateRequest {
  return {
    workspace_id: workspaceId,
    surface: 'local_web',
    ...('receiver' in request
      ? { receiver: request.receiver }
      : { receiver: 'billing_web', intent: request.intent }),
    ...('amountCents' in request ? { amount_cents: request.amountCents } : {}),
    ...('autoTopUp' in request && request.autoTopUp !== undefined
      ? { auto_top_up: request.autoTopUp }
      : {}),
    client_version: __COMFYUI_FRONTEND_VERSION__.slice(0, 64),
  }
}

async function issueBillingHandoff(
  token: string,
  workspaceId: string,
  cloudBaseUrl: string,
  request: BillingHandoffRequest,
  signal: AbortSignal,
): Promise<HandoffIssue> {
  try {
    const response = await fetch(new URL('/api/auth/handoffs', cloudBaseUrl), {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(issueBody(workspaceId, request)),
      signal,
    })
    if (response.status === 401) return { kind: 'sign_in_again' }
    if (!response.ok) return refusal(response)
    const issued = zBillingHandoffCreateResponse.safeParse(
      await response.json(),
    )
    return issued.success
      ? { kind: 'issued', entryUrl: issued.data.entry_url }
      : UNEXPLAINED_REFUSAL
  } catch {
    return UNEXPLAINED_REFUSAL
  }
}

function currentScope(): HandoffScope | undefined {
  const userId = useAuthStore().userId
  const workspaceId =
    useWorkspaceIdentity().activeWorkspaceId ??
    desktopHostUser.value?.workspaceId
  if (!userId || !workspaceId) return undefined
  return { userId, workspaceId, cloudBaseUrl: getComfyCloudBaseUrl() }
}

const SIGN_IN_AGAIN: HandoffIssue = { kind: 'sign_in_again' }

const DISCARDED: BillingHandoffResult = { status: 'error', message: undefined }

function scopeKey(scope: HandoffScope | undefined): string {
  return scope
    ? `${scope.userId} ${scope.workspaceId} ${scope.cloudBaseUrl}`
    : ''
}

interface ScopeWatch {
  readonly changed: () => boolean
  readonly replaced: () => boolean
  readonly stop: () => void
}

function watchScopeChange(): ScopeWatch {
  const started = scopeKey(currentScope())
  let signedOut = false
  let replaced = false
  const stop = watch(
    () => scopeKey(currentScope()),
    (key) => {
      if (key === '') signedOut = true
      else if (key !== started || signedOut) replaced = true
    },
    { flush: 'sync' },
  )
  return {
    changed: () => signedOut || replaced,
    replaced: () => replaced,
    stop,
  }
}

let inFlight = false
let stopReturnRefresh: (() => void) | null = null

function armReturnRefresh(): void {
  stopReturnRefresh?.()
  stopReturnRefresh = registerRefreshOnReturn(refreshBillingAccount)
}

async function issueThroughDesktop(
  workspaceId: string,
  request: BillingHandoffRequest,
): Promise<HandoffIssue> {
  const answer =
    'receiver' in request
      ? await issueDesktopHostBillingHandoff(workspaceId, request.receiver)
      : await issueDesktopHostBillingHandoff(
          workspaceId,
          'billing_web',
          request.intent,
          'amountCents' in request ? request.amountCents : undefined,
        )
  switch (answer.status) {
    case 'issued':
      return { kind: 'issued', entryUrl: answer.entryUrl }
    case 'sign_in_again':
      return SIGN_IN_AGAIN
    case 'refused':
      return { kind: 'refused', message: answer.message, code: answer.code }
    case 'disabled':
      return UNEXPLAINED_REFUSAL
  }
}

function refusedOnAbort(signal: AbortSignal): {
  refusal: Promise<HandoffIssue>
  stop: () => void
} {
  let refuse = () => {}
  const refusal = new Promise<HandoffIssue>((resolve) => {
    refuse = () => resolve(UNEXPLAINED_REFUSAL)
  })
  signal.addEventListener('abort', refuse, { once: true })
  return { refusal, stop: () => signal.removeEventListener('abort', refuse) }
}

async function unlessAbandoned(
  issue: () => Promise<HandoffIssue>,
  signal: AbortSignal,
): Promise<HandoffIssue> {
  if (signal.aborted) return UNEXPLAINED_REFUSAL
  const abandoned = refusedOnAbort(signal)
  return Promise.race([issue(), abandoned.refusal]).finally(abandoned.stop)
}

async function issueWithFreshToken(
  scope: HandoffScope,
  request: BillingHandoffRequest,
  signal: AbortSignal,
): Promise<HandoffIssue> {
  const token = await useAuthStore().getFreshIdToken()
  if (signal.aborted) return UNEXPLAINED_REFUSAL
  if (!token) return SIGN_IN_AGAIN
  return issueBillingHandoff(
    token,
    scope.workspaceId,
    scope.cloudBaseUrl,
    request,
    signal,
  )
}

function issueForScope(
  scope: HandoffScope,
  request: BillingHandoffRequest,
  signal: AbortSignal,
): Promise<HandoffIssue> {
  if (localSurface() === 'desktop')
    return unlessAbandoned(
      () => issueThroughDesktop(scope.workspaceId, request),
      signal,
    )
  const abandonedOrOverdue = combineAbortSignals([
    signal,
    createTimeoutSignal(ISSUE_TIMEOUT_MS),
  ])
  return unlessAbandoned(
    () => issueWithFreshToken(scope, request, abandonedOrOverdue),
    abandonedOrOverdue,
  )
}

function destinationOf(
  request: BillingHandoffRequest,
): LocalHandoffDestination {
  return 'receiver' in request
    ? { receiver: request.receiver, target: request.target }
    : { receiver: 'billing_web', target: request.intent }
}

function settle(
  issue: HandoffIssue,
  scopeChanged: boolean,
  target: LocalHandoffDestination['target'],
  correlationId: string,
): BillingHandoffResult {
  if (scopeChanged)
    return { status: 'error', message: t('billingHandoff.superseded') }
  if (issue.kind === 'issued') {
    armReturnRefresh()
    return {
      status: 'ok',
      url: tagPlatformUrl(issue.entryUrl, target, correlationId),
    }
  }
  if (issue.kind === 'refused')
    return { status: 'error', message: issue.message }
  void useAuthDialogs().showSignInDialog()
  return { status: 'error', message: t('billingHandoff.signInAgain') }
}

function supersededDuring(issue: HandoffIssue, scopeWatch: ScopeWatch) {
  if (scopeWatch.replaced()) return true
  const endedBySignOut =
    issue.kind === 'sign_in_again' && currentScope() === undefined
  return scopeWatch.changed() && !endedBySignOut
}

function trackIssue(
  issue: HandoffIssue,
  scopeChanged: boolean,
  destination: LocalHandoffDestination,
  correlationId: string,
): void {
  const result = scopeChanged
    ? 'superseded'
    : issue.kind === 'issued'
      ? 'opened'
      : issue.kind
  useTelemetry()?.trackBillingEvent({
    operation: 'local_handoff',
    stage: 'launched',
    outcome: result === 'opened' ? 'pending' : 'failed',
    surface: localSurface(),
    ...destination,
    correlation_id: correlationId,
    result,
    ...(issue.kind === 'refused' && issue.code && { error_code: issue.code }),
  })
}

/** The tab a handoff opens in, reserved during the click and showing that checkout is opening. */
export function reserveBillingHandoffTab(): BillingTab | null {
  return reserveBillingTab({
    lang: i18n.global.locale.value,
    tabTitle: t('billingHandoff.openingTabTitle'),
    title: t('billingHandoff.opening'),
    detail: t('billingHandoff.openingDetail'),
  })
}

/** Issues a one-time billing handoff for the signed-in local account, through Desktop's bridge on Desktop; the URL works once, is never shown, and carries the build, the destination and `correlationId` in its query. */
export async function issueLocalBillingHandoff(
  request: BillingHandoffRequest,
  signal: AbortSignal,
  correlationId: string = createJourneyId(),
): Promise<BillingHandoffResult> {
  if (inFlight) return DISCARDED
  const scope = currentScope()
  const scopeWatch = watchScopeChange()
  inFlight = true
  try {
    const issue = scope
      ? await issueForScope(scope, request, signal)
      : SIGN_IN_AGAIN
    if (signal.aborted) return DISCARDED
    const scopeChanged = supersededDuring(issue, scopeWatch)
    const destination = destinationOf(request)
    trackIssue(issue, scopeChanged, destination, correlationId)
    return settle(issue, scopeChanged, destination.target, correlationId)
  } finally {
    scopeWatch.stop()
    inFlight = false
  }
}

/** A Platform page a handoff opens instead of its billing page; Platform reads it from the entry URL's query. */
export type PlatformHandoffView = 'plans'

function withPlatformView(
  entryUrl: string,
  view: PlatformHandoffView | undefined,
): string | undefined {
  if (view === undefined) return entryUrl
  const url = parseUrl(entryUrl)
  if (!url) return undefined
  url.searchParams.set('view', view)
  return url.href
}

/** The Platform link a click followed, and the id its click event carries. */
export interface PlatformHandoffClick {
  readonly target: PlatformHandoffDestination['target']
  readonly correlationId: string
}

/** Opens Platform billing, or the page `view` names, through a one-time handoff, in a tab reserved during the click; a refusal closes the tab and is shown as a toast. */
export async function openPlatformBillingHandoff(
  { target, correlationId }: PlatformHandoffClick,
  view?: PlatformHandoffView,
): Promise<void> {
  if (inFlight) return
  const tab = reserveBillingHandoffTab()
  if (!tab) {
    useToast().error(t('subscription.billingTabBlocked'))
    return
  }
  const issued = await issueLocalBillingHandoff(
    { receiver: 'platform', target },
    new AbortController().signal,
    correlationId,
  )
  const url =
    issued.status === 'ok' ? withPlatformView(issued.url, view) : undefined
  if (url !== undefined) return tab.navigate(url)
  tab.close()
  useToast().error(
    (issued.status === 'error' && issued.message) ||
      t('subscription.billingPortalUnavailable'),
  )
}
