import type { WatchSource } from 'vue'

import type { MessageEnvelope } from './messageArbiter'
import {
  defaultPushedMessageDeps,
  gatePushedMessage,
} from './pushedMessageGate'
import type { PushedMessageDeps, PushedMessageGate } from './pushedMessageGate'

export function whatsNewMessageId(version: string): string {
  return `whats_new:${version}`
}

function whatsNewMessage(version: string): MessageEnvelope {
  return {
    id: whatsNewMessageId(version),
    version: 1,
    class: 'announcement',
    source: 'pushed',
    form: 'card',
    switchedOff: false,
    forUser: true,
  }
}

export function gateWhatsNewDelivery(
  wanted: WatchSource<string | null>,
  deps: PushedMessageDeps,
): PushedMessageGate {
  return gatePushedMessage(
    wanted,
    { message: whatsNewMessage, budget: 'daily' },
    deps,
  )
}

export const defaultWhatsNewDeliveryDeps = defaultPushedMessageDeps
