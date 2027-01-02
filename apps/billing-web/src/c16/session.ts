import type { BillingRequest } from '@comfyorg/account-core/billing'

import { SB122_CLOUD_ORIGIN } from '@/config/billingPreview'
import { BILLING_WEB_ENV, CLOUD_BASE_URL } from '@/config/env'
import { boundWorkspaceId } from '@/entry/workspaceBinding'
import { handoffTab } from '@/handoff/handoffTab'
import {
  billedScope,
  billingWebLivePhase,
  c16OwnerSession,
} from '@/session/billingWebAuth'

import { c16Path, onPreview } from './location'
import { bind, identify, pins, windowKey } from './scope'
import type { Bound, OwnerSession } from './scope'

function ownerTab() {
  return (
    onPreview() &&
    location.href === 'https://' + location.hostname + c16Path &&
    window.top === window.self &&
    handoffTab.value === undefined &&
    billingWebLivePhase.value === 'authenticated'
  )
}

function approved(request: BillingRequest) {
  if (request.method === 'PUT') return request.route === '/billing/auto-reload'
  return (
    request.method === 'GET' &&
    (request.route === '/billing/capabilities' ||
      request.route === '/billing/auto-reload' ||
      request.route.startsWith('/billing/auto-reload/preview?'))
  )
}

function guard(request: BillingRequest, current: () => boolean): typeof fetch {
  let written = false
  return async (input, init) => {
    if (
      !current() ||
      written ||
      !approved(request) ||
      init?.method !== request.method ||
      String(input) !== SB122_CLOUD_ORIGIN + '/api' + request.route
    )
      return new Response(null, { status: 409 })
    written = request.method === 'PUT'
    return globalThis.fetch(input, {
      ...init,
      cache: 'no-store',
      redirect: 'error',
    })
  }
}

function stillBound(signal: AbortSignal, workspace: string) {
  return !signal.aborted && ownerTab() && workspace === boundWorkspaceId()
}

async function createSession(
  signal: AbortSignal,
): Promise<OwnerSession | undefined> {
  if (!ownerTab()) return
  const session = c16OwnerSession()
  const workspace = session?.scopeSource.getScope()?.workspaceId
  if (!session || !workspace || workspace !== boundWorkspaceId()) return
  const plan = await identify(workspace)
  if (!plan || !stillBound(signal, workspace)) return
  return {
    identity: session.mode,
    scopeSource: session.scopeSource,
    context: () => ({
      href: location.href,
      cloud: CLOUD_BASE_URL,
      mode: BILLING_WEB_ENV,
      authenticated: billingWebLivePhase.value === 'authenticated',
      topLevel: window.top === window.self,
      handoff: handoffTab.value !== undefined,
      bound: boundWorkspaceId(),
      billedWorkspace: billedScope.value?.workspace.id ?? '',
      billedUid: billedScope.value?.uid ?? '',
      plan,
      workerPins: [pins.Standard, pins.Team],
    }),
    transport: (request, current) =>
      session.connect(guard(request, current), workspace)(request),
  }
}

export async function openOwner(
  signal: AbortSignal,
): Promise<Bound | undefined> {
  try {
    const session = await createSession(signal)
    const owner = session && bind(session, signal)
    if (!owner) return
    return await navigator.locks.request(
      windowKey,
      { ifAvailable: true },
      async (lock) =>
        lock && (await owner.authorize()) && owner.matches()
          ? owner
          : undefined,
    )
  } catch {
    return
  }
}
