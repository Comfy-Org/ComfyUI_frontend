import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

/** What the selection toolbox name field names: an output, or the getters of one name; `releasesSocket` when opening it selected the socket the field anchors to. */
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
