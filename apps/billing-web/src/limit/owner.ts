import type {
  BillingScope,
  BillingTransport,
} from '@comfyorg/account-core/billing'
import {
  createAutoTopUpReader,
  createCapabilitiesReader,
  previewAutoTopUp,
  saveAutoTopUp,
} from '@comfyorg/account-core/billing'

import { SB122_CLOUD_ORIGIN } from '@/config/billingPreview'
import { boundWorkspaceId } from '@/entry/workspaceBinding'
import { handoffTab } from '@/handoff/handoffTab'
import { identifyFixture, limitOrigin, limitPath } from '@/limit/fixture'
import {
  billedScope,
  billingWebLivePhase,
  limitOwnerSession,
} from '@/session/billingWebAuth'

function inOwnerTab() {
  return (
    limitOrigin() &&
    location.pathname === limitPath &&
    !location.hash &&
    !location.search &&
    window.top === window.self &&
    handoffTab.value === undefined &&
    billingWebLivePhase.value === 'authenticated'
  )
}

function stillBound(scope: BillingScope, current?: BillingScope) {
  return (
    inOwnerTab() &&
    current?.role === scope.role &&
    current.workspaceId === scope.workspaceId &&
    current.userId === scope.userId &&
    billedScope.value?.workspace.id === scope.workspaceId &&
    billedScope.value.uid === scope.userId &&
    boundWorkspaceId() === scope.workspaceId
  )
}

const readPaths = new Set([
  '/api/billing/auto-reload',
  '/api/billing/capabilities',
  '/api/billing/auto-reload/preview',
])

export async function resolveOwner(signal: AbortSignal) {
  const session = limitOwnerSession()
  const scope = session?.scopeSource.getScope()
  if (!session || !scope || !stillBound(scope, scope)) throw new Error()
  const { scopeSource } = session
  const fixture = await identifyFixture(scope.workspaceId)
  if (!fixture) throw new Error()
  const verify = () => {
    if (signal.aborted || !stillBound(scope, scopeSource.getScope()))
      throw new Error()
  }
  verify()
  let sent = false
  const transport: BillingTransport = session.connect(async (input, init) => {
    verify()
    const url = new URL(String(input))
    if (url.origin !== SB122_CLOUD_ORIGIN) throw new Error()
    const method = init?.method
    if (method === 'PUT') {
      if (sent || url.pathname !== '/api/billing/auto-reload' || url.search)
        throw new Error()
      sent = true
    } else if (method !== 'GET' || !readPaths.has(url.pathname)) {
      throw new Error()
    }
    return globalThis.fetch(input, {
      ...init,
      cache: 'no-store',
      redirect: 'error',
    })
  }, scope.workspaceId)
  const caps = createCapabilitiesReader({ transport, scopeSource })
  try {
    const rights = await caps.read({ forceRefresh: true, signal })
    if (rights.status !== 'ok') throw new Error()
    if (!rights.value.capabilities.can_manage_auto_top_up) throw new Error()
    verify()
    return { fixture, verify, transport, scopeSource, rights: rights.value }
  } finally {
    caps.dispose()
  }
}

export async function connectOwner(signal: AbortSignal) {
  const { fixture, verify, transport, scopeSource, rights } =
    await resolveOwner(signal)
  const settings = createAutoTopUpReader({ transport, scopeSource })
  try {
    const result = await settings.read({ forceRefresh: true, signal })
    if (result.status !== 'ok') throw new Error()
    verify()
    return {
      fixture,
      settings: result.value.settings,
      available: rights.autoTopUpEnabled,
      setup: rights.autoTopUpSetup?.state,
      verify,
      preview: async (threshold: number, target: number, budget: number) => {
        verify()
        const response = await previewAutoTopUp(
          transport,
          {
            threshold_credits: threshold,
            target_credits: target,
            monthly_budget_cents: budget,
          },
          { signal },
        )
        verify()
        if (response.status !== 'ok') throw new Error()
        return response.value
      },
      save: async (
        enabled: boolean,
        threshold: number,
        target: number,
        budget: number,
      ) => {
        verify()
        const response = await saveAutoTopUp(
          transport,
          {
            enabled,
            threshold_credits: threshold,
            target_credits: target,
            monthly_budget_cents: budget,
          },
          { signal },
        )
        verify()
        if (response.status !== 'ok') throw new Error()
        return response.value
      },
    }
  } finally {
    settings.dispose()
  }
}

export type Owner = Awaited<ReturnType<typeof connectOwner>>
