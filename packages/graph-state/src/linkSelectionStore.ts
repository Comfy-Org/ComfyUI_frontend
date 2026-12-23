import type { LLink } from '@comfyorg/graph-model/entityRegistry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

interface SelectedSocket {
  readonly nodeId: NodeId
  readonly slot: number
  readonly direction: SlotDirection
}

interface LinkSelection {
  readonly links: readonly LLink[]
  readonly marquee: Bounds
  readonly anchorX: number
  readonly socket?: SelectedSocket
}

export const useLinkSelectionStore = defineStore('linkSelection', () => {
  const selection = shallowRef<LinkSelection | null>(null)

  function select(next: LinkSelection): void {
    selection.value = next.links.length || next.socket ? next : null
  }

  function clear(): boolean {
    if (!selection.value) return false
    selection.value = null
    return true
  }

  return { selection, select, clear }
})
