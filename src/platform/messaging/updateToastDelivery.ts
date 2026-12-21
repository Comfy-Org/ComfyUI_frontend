import type { WatchSource } from 'vue'

import type { MessageEnvelope } from './messageArbiter'
import {
  defaultPushedMessageDeps,
  gatePushedMessage,
} from './pushedMessageGate'
import type { PushedMessageDeps, PushedMessageGate } from './pushedMessageGate'

/** Message ID the update toast uses in the slot and in lifecycle events. */
export function updateToastMessageId(version: string): string {
  return `update_toast:${version}`
}

function updateToastMessage(version: string): MessageEnvelope {
  return {
    id: updateToastMessageId(version),
    version: 1,
    class: 'recommended_update',
    source: 'pushed',
    form: 'card',
    switchedOff: false,
    forUser: true,
  }
}

/** Allows the wanted update toast version only while it holds the pushed slot. */
export function gateUpdateToastDelivery(
  wanted: WatchSource<string | null>,
  deps: PushedMessageDeps,
): PushedMessageGate {
  return gatePushedMessage(
    wanted,
    { message: updateToastMessage, budget: 'daily' },
    deps,
  )
}

export const defaultUpdateToastDeliveryDeps = defaultPushedMessageDeps
