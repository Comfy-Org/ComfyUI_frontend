import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

/**
 * Proposal H — Op 1 (`SmartSwitch` dynamic slots):
 * Uses `onLocalCommit` (strictly ignores `'undo' | 'redo' | 'remote' | 'load'`,
 * preventing CRDT echo loops and Ben's KJNodes/rgthree redo-stack wipe bug) plus
 * granular `addInput`/`removeInput` ops with a 4-pass host re-entry cap.
 */
export const activateSmartSwitchHybrid: SimulacrumActivate = (ctx) => {
  ctx.documents.onLocalCommit(({ doc }) => {
    doc.edit((tx) => {
      for (const node of doc.queryNodes({
        scope: 'all',
        type: 'SmartSwitch'
      })) {
        const dyn = node.inputs.filter((slot) => /^input_\d+$/.test(slot.name))
        if (dyn.every((slot) => slot.isConnected)) {
          tx.node(node.id).addInput({
            name: `input_${dyn.length + 1}`,
            type: '*'
          })
          continue
        }

        let tail = dyn.length - 1
        while (
          tail > 0 &&
          !dyn[tail].isConnected &&
          !dyn[tail - 1].isConnected
        ) {
          tx.node(node.id).removeInput(dyn[tail].name)
          tail -= 1
        }
      }
    })
  })
}
