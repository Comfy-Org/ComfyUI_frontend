import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID
} from '@/lib/litegraph/src/constants'
import type { LLink } from '@/lib/litegraph/src/litegraph'
import { isNodeSlot } from '@/lib/litegraph/src/subgraph/subgraphTypeGuards'

import { linkQuestion } from '@/lib/litegraph/src/linkQuestion'
import type { LinkEnd } from '@/lib/litegraph/src/linkQuestion'

import { asking } from '@/platform/nodeApi/v4/edit/questionHooks'
import type {
  ConnectCandidate,
  ConnectionChangeEvent
} from '@/platform/nodeApi/v4/types'
import type { Deliver, MethodInstaller } from './dispatchContext'

/** Delivers the hooks about a node's links: whether one may be made, and after one changes. */
export function connectionInstallers(
  deliver: Deliver
): Record<string, MethodInstaller> {
  return {
    onConnectionsChange(target, type) {
      const previous = target.onConnectionsChange
      target.onConnectionsChange = function (
        slotType,
        index,
        connected,
        link,
        slot
      ) {
        previous?.call(this, slotType, index, connected, link, slot)
        if (connected && !link) return
        const input = slotType === NodeSlotType.INPUT
        const side = input ? 'input' : 'output'
        const event: ConnectionChangeEvent = Object.freeze({
          side,
          index,
          name: isNodeSlot(slot)
            ? slot.name
            : ((input ? this.inputs : this.outputs)[index]?.name ?? slot.name),
          connected,
          ...peerOf(link ?? undefined, side)
        })
        deliver(type, 'onConnectionsChanged', this, (callback, handle) =>
          callback(handle, event)
        )
      }
    },
    linkQuestion(target, type) {
      const previous = target[linkQuestion]
      target[linkQuestion] = function (side, index, peer) {
        if (previous?.call(this, side, index, peer) === false) return false
        const candidate = connectCandidate(side, index, peer)
        return !deliver(type, 'canConnect', this, (callback, handle) =>
          asking('canConnect', () => callback(handle, candidate))
        ).includes(false)
      }
    }
  }
}

type Peer = Pick<ConnectionChangeEvent, 'peerNodeId' | 'peerIndex'>

const NO_PEER: Peer = Object.freeze({
  peerNodeId: undefined,
  peerIndex: undefined
})

function peerOf(
  link: LLink | undefined,
  side: ConnectionChangeEvent['side']
): Peer {
  if (!link) return NO_PEER
  return side === 'input'
    ? peerAt(link.origin_id, link.origin_slot)
    : peerAt(link.target_id, link.target_slot)
}

function peerAt(nodeId: unknown, peerIndex: number): Peer {
  return nodeId === SUBGRAPH_INPUT_ID || nodeId === SUBGRAPH_OUTPUT_ID
    ? NO_PEER
    : { peerNodeId: String(nodeId), peerIndex }
}

function connectCandidate(
  side: ConnectCandidate['side'],
  index: number,
  peer: LinkEnd
): ConnectCandidate {
  return Object.freeze({
    side,
    index,
    ...(peer.node === undefined || peer.index === undefined
      ? NO_PEER
      : peerAt(peer.node.id, peer.index)),
    peerType: String(peer.type)
  })
}
