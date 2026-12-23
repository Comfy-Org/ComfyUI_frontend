import type { LocationQueryRaw } from 'vue-router'

const PAYMENT_PARAMS = ['topup', 'pricing', 'settings']
const PAYMENT_WORKSPACE_KEY = 'paymentLinkWorkspace'

function readPaymentLinkWorkspace(): unknown {
  return window.history.state?.[PAYMENT_WORKSPACE_KEY]
}

function writePaymentLinkWorkspace(workspace: string | undefined): void {
  const state = { ...window.history.state }
  if (workspace === undefined) delete state[PAYMENT_WORKSPACE_KEY]
  else state[PAYMENT_WORKSPACE_KEY] = workspace
  window.history.replaceState(state, '')
}

function requestedWorkspace(value: LocationQueryRaw[string]): string {
  const values = Array.isArray(value) ? value : [value]
  return values.map((entry) => entry ?? '').join(',') || ','
}

export function rememberPaymentLinkWorkspace(query: LocationQueryRaw): void {
  if (!('workspace' in query)) return
  if (!PAYMENT_PARAMS.some((param) => param in query)) return
  writePaymentLinkWorkspace(requestedWorkspace(query.workspace))
}

export function isPaymentLinkWorkspaceRefused(
  activeWorkspaceId: string | undefined,
): boolean {
  const requested = readPaymentLinkWorkspace()
  return typeof requested === 'string' && requested !== activeWorkspaceId
}

export function forgetPaymentLinkWorkspace(): void {
  if (readPaymentLinkWorkspace() !== undefined)
    writePaymentLinkWorkspace(undefined)
}
