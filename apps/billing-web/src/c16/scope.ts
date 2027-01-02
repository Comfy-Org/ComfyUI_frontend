import { createCapabilitiesReader } from '@comfyorg/account-core/billing'
import type {
  BillingScope,
  BillingScopeSource,
  BillingTransport,
} from '@comfyorg/account-core/billing'
import { zBillingCapabilityScope } from '@comfyorg/ingest-types/zod'

import { SB122_BILLING_HOST, SB122_CLOUD_ORIGIN } from '@/config/billingPreview'

import { pins } from './pins'

export { pins }

export type Fixture = keyof typeof pins

export interface OwnerSession {
  readonly scopeSource: BillingScopeSource
  readonly transport: (
    request: Parameters<BillingTransport>[0],
    current: () => boolean,
  ) => ReturnType<BillingTransport>
  readonly identity: 'session-client' | 'web-session'
  readonly context: () => {
    readonly href: string
    readonly cloud: string
    readonly mode: string
    readonly authenticated: boolean
    readonly topLevel: boolean
    readonly handoff: boolean
    readonly bound?: string
    readonly billedWorkspace: string
    readonly billedUid: string
    readonly workerPins: readonly string[]
    readonly plan: Fixture
  }
}

async function fingerprint(input: string) {
  const bytes = new TextEncoder().encode('pr-22415:' + input)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

export async function identify(
  workspace: string,
): Promise<Fixture | undefined> {
  if (!/^w-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(workspace)) return
  const digest = await fingerprint(workspace)
  if (digest === pins.Standard) return 'Standard'
  return digest === pins.Team ? 'Team' : undefined
}

function canonicalActor(body: unknown, workspace: string) {
  if (!body || typeof body !== 'object' || !('resolved_for' in body)) return
  const scope = zBillingCapabilityScope.safeParse(body.resolved_for)
  if (
    scope.success &&
    scope.data.workspace_id === workspace &&
    scope.data.user_id.trim() !== '' &&
    scope.data.user_id.trim() === scope.data.user_id
  )
    return scope.data.user_id
  return undefined
}

export const windowKey = 'sb122:c16:v1:'

function remember(kind: 'actor' | 'login', value: string) {
  const slot = windowKey + kind
  if (localStorage.getItem(slot) === null) localStorage.setItem(slot, value)
  return localStorage.getItem(slot) === value
}

type OwnerTab = ReturnType<OwnerSession['context']>

function inPreview(tab: OwnerTab) {
  return (
    tab.mode === 'test' &&
    tab.cloud === SB122_CLOUD_ORIGIN &&
    tab.href === 'https://' + SB122_BILLING_HOST + '/qa/c16-reload' &&
    tab.authenticated &&
    tab.topLevel &&
    !tab.handoff
  )
}

function pinnedPlan(tab: OwnerTab, plan: Fixture) {
  return (
    tab.plan === plan &&
    tab.workerPins.length === 2 &&
    tab.workerPins[0] === pins.Standard &&
    tab.workerPins[1] === pins.Team
  )
}

function inScope(
  tab: OwnerTab,
  active: BillingScope | undefined,
  expected: BillingScope,
) {
  return (
    active?.userId === expected.userId &&
    active.workspaceId === expected.workspaceId &&
    active.role === expected.role &&
    tab.billedWorkspace === expected.workspaceId &&
    tab.billedUid === expected.userId &&
    tab.bound === expected.workspaceId
  )
}

export function bind(session: OwnerSession, signal: AbortSignal) {
  const { scopeSource } = session
  const scope = scopeSource.getScope()
  if (!scope || !scope.userId.trim() || pins.Standard === pins.Team) return
  const { workspaceId, userId, role } = scope
  const { plan } = session.context()
  let changed = false
  let actor: string | undefined
  let login: string | undefined
  function sameActor() {
    try {
      return (
        (!actor || localStorage.getItem(windowKey + 'actor') === actor) &&
        (!login || localStorage.getItem(windowKey + 'login') === login)
      )
    } catch {
      return false
    }
  }
  const matches = () => {
    const active = scopeSource.getScope()
    const tab = session.context()
    return (
      !signal.aborted &&
      !changed &&
      sameActor() &&
      inPreview(tab) &&
      pinnedPlan(tab, plan) &&
      inScope(tab, active, { workspaceId, userId, role })
    )
  }
  if (!matches()) return
  const dispose = scopeSource.subscribe(() => {
    if (!matches()) changed = true
  })
  signal.addEventListener('abort', dispose, { once: true })
  const web = session.identity === 'web-session'
  const verified = async () =>
    matches() && (await fingerprint(workspaceId)) === pins[plan] && matches()
  let resolved: string | undefined
  const denied = { status: 'error', code: 'REQUEST_FAILED' } as const
  const transport: BillingTransport = async (request) => {
    if (!matches()) return denied
    const result = await session.transport(request, matches)
    if (request.route === '/billing/capabilities' && result.status === 'ok') {
      resolved = canonicalActor(result.value.body, workspaceId)
      if (!resolved || (web && resolved !== userId)) return denied
    }
    return matches() ? result : denied
  }
  async function confirmActor(canonical: string) {
    const subject = await fingerprint('c16:actor:' + canonical)
    const uid = web ? undefined : await fingerprint('c16:uid:' + userId)
    if (
      !matches() ||
      (actor && actor !== subject) ||
      !remember('actor', subject) ||
      (uid && !remember('login', uid))
    )
      return false
    actor = subject
    login = uid
    return true
  }
  async function authorize() {
    if (!(await verified())) return
    const reader = createCapabilitiesReader({ transport, scopeSource })
    try {
      const result = await reader.read({ forceRefresh: true, signal })
      if (result.status !== 'ok' || !resolved || !matches()) return
      if (!result.value.capabilities.can_manage_auto_top_up) return
      if (!(await confirmActor(resolved))) return
      return matches() ? result.value : undefined
    } finally {
      reader.dispose()
    }
  }
  return { plan, matches, authorize, transport, scopeSource, signal }
}

export type Bound = NonNullable<ReturnType<typeof bind>>
