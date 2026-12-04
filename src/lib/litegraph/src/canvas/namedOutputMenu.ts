import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { IFoundSlot } from '@comfyorg/graph-model/slots'

import { t } from '@/i18n'

import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'
import type { LinkRenameHost } from './linkVisibility'
import {
  connectWithHiddenLink,
  getInputTargetPicker,
  getNamedOutputPicker,
  getOutputName,
  setOutputName
} from './namedOutputs'
import type { SlotPickerEntry } from './namedOutputs'

function toMenu(entries: SlotPickerEntry[]): IContextMenuValue[] {
  return entries.map(({ label, action, children }) =>
    children
      ? {
          content: label,
          has_submenu: true,
          submenu: { options: toMenu(children) }
        }
      : { content: label, callback: action }
  )
}

function pickerMenu(
  content: string,
  entries: SlotPickerEntry[]
): IContextMenuValue[] {
  if (!entries.length) return []
  return [{ content, has_submenu: true, submenu: { options: toMenu(entries) } }]
}

/** Slot menu entries for connecting by name and naming outputs. */
export function getNamedLinkSlotMenuOptions(
  canvas: LinkRenameHost,
  graph: LGraph,
  node: LGraphNode,
  slot: IFoundSlot,
  event: CanvasPointerEvent
): IContextMenuValue[] {
  const ref = { nodeId: node.id, slot: slot.slot }
  if (!slot.output)
    return pickerMenu(
      t('contextMenu.Connect to Named Output'),
      getNamedOutputPicker(graph, ref, (output, outputGraph) =>
        connectWithHiddenLink(canvas, graph, output, ref, outputGraph)
      )
    )
  const name = getOutputName(graph, node.id, slot.slot)
  return [
    {
      content: t('contextMenu.Name Output'),
      callback: () => {
        canvas.prompt(
          t('contextMenu.Name Output'),
          name ?? '',
          (value) => setOutputName(canvas, graph, ref, value),
          event
        )
      }
    },
    ...pickerMenu(
      t('contextMenu.Connect to Input'),
      getInputTargetPicker(graph, ref, (input) =>
        connectWithHiddenLink(canvas, graph, ref, input)
      )
    )
  ]
}
