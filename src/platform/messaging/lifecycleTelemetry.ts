import type { MessageLifecycleRecordedMetadata } from '@comfyorg/telemetry/types'

import type { LifecycleEvent } from './messageLifecycle'

type LifecycleSender = (metadata: MessageLifecycleRecordedMetadata) => void

/** Sends shown and ending steps; skips `eligible` and never sends IDs of people. */
export function lifecycleTelemetrySink(
  send: () => LifecycleSender | undefined,
): (event: LifecycleEvent) => undefined {
  return (event) => {
    if (event.kind === 'eligible') return undefined
    send()?.({
      message_id: event.messageId,
      message_version: event.version,
      kind: event.kind,
      attempt_id: event.attemptId,
      ...(event.reason ? { reason: event.reason } : {}),
    })
    return undefined
  }
}
