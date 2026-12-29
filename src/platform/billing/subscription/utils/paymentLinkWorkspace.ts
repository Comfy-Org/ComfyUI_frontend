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

/** Remembers the workspace a payment link names, so it outlives the loaders
 * that strip `workspace` and the reload a workspace switch triggers. */
export function rememberPaymentLinkWorkspace(query: LocationQueryRaw): void {
  if (!('workspace' in query)) return
  if (!PAYMENT_PARAMS.some((param) => param in query)) return
  writePaymentLinkWorkspace(requestedWorkspace(query.workspace))
}

/** Whether a remembered payment link names a workspace other than the active one. */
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
