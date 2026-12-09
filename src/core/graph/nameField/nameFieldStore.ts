import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

import type { UUID } from '@/utils/uuid'

/** What the selection toolbox name field names: an output's link name, the getters of one link name, or a slot's display label; `releasesSocket` when opening it selected the socket the field anchors to. */
export type NameFieldTarget = (
  | {
      readonly kind: 'output'
      readonly nodeId: NodeId
      readonly slot: number
      readonly inputId?: UUID
    }
  | {
      readonly kind: 'links'
      readonly linkIds: readonly LinkId[]
      readonly stackKey?: string
    }
  | {
      readonly kind: 'slotLabel'
      readonly nodeId: NodeId
      readonly slot: number
      readonly direction: SlotDirection
    }
) & { readonly releasesSocket?: boolean }

export const useNameFieldStore = defineStore('nameField', () => {
  const target = shallowRef<NameFieldTarget | null>(null)

  function open(next: NameFieldTarget): void {
    target.value = next
  }

  function close(): void {
    target.value = null
  }

  return { target, open, close }
})
