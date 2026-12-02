import type {
  NodeHandleMembers,
  NodeHandles
} from '@/platform/nodeApi/v4/nodeHandle'
import { checkedString } from './checkedArguments'
import type { EditCore } from './edits'
import type { SlotHandles } from './liveSlot'
import { setNodeProgress, setNodeStatus } from '@/systems/nodeStatus'
import { checkedProgress, checkedStatus } from './nodeStatus'
import { refuseEditWhileAsked } from './questionHooks'
import { slotCollection } from './slotCollection'
import type { NodePatch } from './nodePatch'
import { snapshotOf } from './nodeSnapshot'

export function nodeHandleMembers(
  handle: object,
  edits: EditCore,
  nodes: NodeHandles,
  slots: SlotHandles,
  packOf: (member: string, packId: unknown) => string
): Omit<NodeHandleMembers, 'widgets' | 'getScreenRect' | 'getSlotPosition'> {
  const update = (member: string, patch: NodePatch) =>
    edits.updateNode(handle, patch, member)
  const live = () => nodes.locator(handle)?.()?.node

  return {
    setTitle: (title) => update('setTitle', { title }),
    setMode: (mode) => update('setMode', { mode }),
    setCollapsed: (collapsed) => update('setCollapsed', { collapsed }),
    setColor: (color) => update('setColor', { color }),
    setBgColor: (bgColor) => update('setBgColor', { bgColor }),
    setShape: (shape) => update('setShape', { shape }),
    setProperty: (name, value) =>
      update('setProperty', {
        properties: { [checkedString('setProperty', 'name', name)]: value }
      }),
    setPosition: (position) => update('setPosition', { position }),
    setSize: (size) => update('setSize', { size }),
    fitHeight: () => update('fitHeight', { fitHeight: true }),
    remove: () => edits.removeNode(handle),

    inputs: slotCollection(handle, nodes, {
      slotsOf: (node) => node.inputs,
      handleFor: slots.inputHandle,
      add: (name, type, options) =>
        edits.addInput(handle, name, type, options, 'add'),
      remove: (slot) => edits.removeSlot(slot, 'remove'),
      reorder: (names) => edits.reorderSlots(handle, 'input', names, 'reorder')
    }),
    outputs: slotCollection(handle, nodes, {
      slotsOf: (node) => node.outputs,
      handleFor: slots.outputHandle,
      add: (name, type, options) =>
        edits.addOutput(handle, name, type, options, 'add'),
      remove: (slot) => edits.removeSlot(slot, 'remove'),
      reorder: (names) => edits.reorderSlots(handle, 'output', names, 'reorder')
    }),

    snapshot() {
      const node = live()
      return node && snapshotOf(node)
    },
    setStatus(packId, level, text) {
      const owner = packOf('setStatus', packId)
      const status = checkedStatus(level, text)
      refuseEditWhileAsked()
      const node = live()
      if (!node) return false
      setNodeStatus(node, owner, status)
      return true
    },
    setProgress(packId, fraction) {
      const owner = packOf('setProgress', packId)
      const shown = checkedProgress(fraction)
      refuseEditWhileAsked()
      const node = live()
      if (!node) return false
      setNodeProgress(node, owner, shown)
      return true
    }
  }
}
