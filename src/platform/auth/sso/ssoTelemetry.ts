import type {
  SsoFlow,
  SsoRequiredPresentation,
  SsoRequiredTrigger,
  SsoSignInFailureReason,
  SsoSurface,
} from '@comfyorg/account-core/telemetry'
import {
  createSsoFlow,
  SSO_TELEMETRY_EVENT,
  ssoFlowStore,
} from '@comfyorg/account-core/telemetry'

import { useTelemetry } from '@comfyorg/telemetry'

let signedInFlow: SsoFlow | undefined

function flowProperties({ flowId, surface }: SsoFlow) {
  return { surface, flow_id: flowId }
}

export function trackSsoRequiredShown(
  surface: SsoSurface,
  trigger: SsoRequiredTrigger,
  presentation: SsoRequiredPresentation,
): void {
  const telemetry = useTelemetry()
  if (!telemetry) return
  const flow = ssoFlowStore.start(
    trigger === 'customer_create' ? 'cloud_customer_create' : surface,
    presentation === 'redirect',
  )
  telemetry.trackSsoEvent({
    name: SSO_TELEMETRY_EVENT.requiredShown,
    properties: { ...flowProperties(flow), trigger, presentation },
  })
}

export function trackSsoContinueClicked(surface: SsoSurface): void {
  const telemetry = useTelemetry()
  if (!telemetry) return
  const flow = ssoFlowStore.markContinued(surface)
  telemetry.trackSsoEvent({
    name: SSO_TELEMETRY_EVENT.continueClicked,
    properties: flowProperties(flow),
  })
}

export function trackSsoSignInFailed(
  reason: SsoSignInFailureReason,
  surface: SsoSurface,
): void {
  const telemetry = useTelemetry()
  if (!telemetry) return
  const flow = ssoFlowStore.finish() ?? createSsoFlow(surface)
  telemetry.trackSsoEvent({
    name: SSO_TELEMETRY_EVENT.signInFailed,
    properties: { ...flowProperties(flow), reason },
  })
}

export function trackSsoSignInCompleted(): void {
  const flow = ssoFlowStore.finish()
  if (!flow?.continued) return
  signedInFlow = flow
  useTelemetry()?.trackSsoEvent({
    name: SSO_TELEMETRY_EVENT.signInCompleted,
    properties: flowProperties(flow),
  })
}

export function abandonSsoFlow(): void {
  ssoFlowStore.abandon()
}

export function endSsoFlow(): void {
  ssoFlowStore.finish()
}

export function trackSsoWorkspaceLanded(
  landedInDefaultWorkspace: boolean,
): void {
  const flow = signedInFlow
  signedInFlow = undefined
  if (!flow) return
  useTelemetry()?.trackSsoEvent({
    name: SSO_TELEMETRY_EVENT.workspaceLanded,
    properties: {
      ...flowProperties(flow),
      landed_in_default_workspace: landedInDefaultWorkspace,
    },
  })
}
