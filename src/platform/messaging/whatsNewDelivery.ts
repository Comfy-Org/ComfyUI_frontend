import type { WatchSource } from 'vue'

import type { MessageEnvelope } from './messageArbiter'
import {
  defaultPushedMessageDeps,
  gatePushedMessage,
} from './pushedMessageGate'
import type { PushedMessageDeps, PushedMessageGate } from './pushedMessageGate'

/** Message ID the What's New popup uses in the slot and in lifecycle events. */
export function whatsNewMessageId(version: string): string {
  return `whats_new:${version}`
}

/**
 * Key the What's New popup asks the slot for: the version, plus the note's
 * document ID when it has one, so a different note of the same version must
 * win the slot again.
 */
export function whatsNewDeliveryKey(note: {
  version: string
  document_id?: string
}): string {
  const documentId = note.document_id?.trim()
  return documentId ? `${note.version}:${documentId}` : note.version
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

/** Allows the wanted What's New version only while it holds the pushed slot. */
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
