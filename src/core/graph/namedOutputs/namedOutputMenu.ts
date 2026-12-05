import { groupBy } from 'es-toolkit'

import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'

import type { MenuOption, SubMenuOption } from '@/composables/graph/menuOption'
import { t } from '@/i18n'
import type {
  LinkMutationHost,
  LinkRenameHost
} from '@/lib/litegraph/src/canvas/linkVisibility'
import { inputHasLink } from '@/lib/litegraph/src/node/slotLinks'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'

import {
  connectWithHiddenLink,
  defaultOutputLabel,
  getOutputLabels,
  getTakeableOutputNames,
  removeOutputName,
  setOutputName,
  takeOutputName
} from './namedOutputs'
import type { NamedSlot, SlotRef } from './namedOutputs'

function slotLabel(slot: INodeSlot): string {
  return slot.label || slot.localized_name || slot.name
}

function nodeLabel(node: LGraphNode): string {
  return `${node.title} #${node.id}`
}

function byLabel(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label)
}

function namedOutputPicker(
  graph: LGraph,
  input: SlotRef,
  pick: (output: NamedSlot) => void
): SubMenuOption[] {
  const inputSlot = input.node.inputs[input.slot]
  const sources = graph.nodes.flatMap((node) =>
    node.outputs.flatMap((output, slot) =>
      node.canConnectTo(input.node, inputSlot, output)
        ? getOutputLabels(graph, { node, slot }).map((name) => ({
            name,
            label: nodeLabel(node),
            action: () => pick({ node, slot, label: name })
          }))
        : []
    )
  )
  return Object.entries(groupBy(sources, ({ name }) => name))
    .map(([name, [first, ...rest]]): SubMenuOption =>
      rest.length
        ? { label: name, submenu: [first, ...rest].sort(byLabel) }
        : { label: `${name} (${first.label})`, action: first.action }
    )
    .sort(byLabel)
}

function inputTargetPicker(
  graph: LGraph,
  output: SlotRef,
  pick: (input: SlotRef) => void
): SubMenuOption[] {
  const outputSlot = output.node.outputs[output.slot]
  return graph.nodes
    .map((node) => ({
      label: nodeLabel(node),
      submenu: node.inputs.flatMap((input, slot) =>
        !inputHasLink(graph, node.id, slot) &&
        output.node.canConnectTo(node, input, outputSlot)
          ? [{ label: slotLabel(input), action: () => pick({ node, slot }) }]
          : []
      )
    }))
    .filter(({ submenu }) => submenu.length)
    .sort(byLabel)
}

function getterTargetPicker(
  graph: LGraph,
  output: SlotRef,
  pick: (input: SlotRef, label?: string) => void
): SubMenuOption[] {
  const labels = getOutputLabels(graph, output)
  if (labels.length < 2) return inputTargetPicker(graph, output, pick)
  return labels
    .map((label) => ({
      label,
      submenu: inputTargetPicker(graph, output, (input) => pick(input, label))
    }))
    .filter(({ submenu }) => submenu.length)
}

function takeNamePicker(
  graph: LGraph,
  output: SlotRef,
  pick: (holder: NamedSlot) => void
): SubMenuOption[] {
  return getTakeableOutputNames(graph, output)
    .map((holder) => ({
      label: `${holder.label} (${nodeLabel(holder.node)})`,
      action: () => pick(holder)
    }))
    .sort(byLabel)
}

function removeNamePicker(
  graph: LGraph,
  output: SlotRef,
  pick: (named: NamedSlot) => void
): SubMenuOption[] {
  return getOutputLabels(graph, output).map((label) => ({
    label,
    action: () => pick({ ...output, label })
  }))
}

function picker(
  id:
    | 'connectNamedOutput'
    | 'connectToInput'
    | 'takeOutputName'
    | 'removeOutputName',
  label: string,
  icon: string,
  submenu: SubMenuOption[]
): MenuOption {
  return {
    id,
    label,
    icon,
    hasSubmenu: true,
    submenu,
    disabled: !submenu.length
  }
}

/** Slot menu options for connecting by name and naming outputs; `promptName` asks for a name, resolving null on cancel. */
export function getNamedLinkSlotOptions(
  host: LinkMutationHost,
  graph: LGraph,
  slot: SlotRef & { direction: SlotDirection },
  promptName: (current: string) => Promise<string | null>
): MenuOption[] {
  const ref = { node: slot.node, slot: slot.slot }
  if (slot.direction === 'input')
    return [
      picker(
        'connectNamedOutput',
        t('contextMenu.Connect to Named Output'),
        'icon-[lucide--link]',
        namedOutputPicker(graph, ref, (output) =>
          connectWithHiddenLink(host, graph, output, ref, output.label)
        )
      )
    ]
  return [
    {
      id: 'nameOutput',
      label: t('contextMenu.Name Output'),
      icon: 'icon-[lucide--tag]',
      action: async () => {
        const value = await promptName(
          getOutputLabels(graph, ref).length
            ? ''
            : defaultOutputLabel(graph, ref)
        )
        if (value !== null) setOutputName(host, graph, ref, value)
      }
    },
    picker(
      'connectToInput',
      t('contextMenu.Connect to Input'),
      'icon-[lucide--cable]',
      getterTargetPicker(graph, ref, (input, label) =>
        connectWithHiddenLink(host, graph, ref, input, label)
      )
    ),
    picker(
      'takeOutputName',
      t('contextMenu.Take Name'),
      'icon-[lucide--arrow-down-to-dot]',
      takeNamePicker(graph, ref, (holder) =>
        takeOutputName(host, graph, holder, ref)
      )
    ),
    picker(
      'removeOutputName',
      t('contextMenu.Remove Name'),
      'icon-[lucide--tag-x]',
      removeNamePicker(graph, ref, (named) =>
        removeOutputName(host, graph, named)
      )
    )
  ]
}

function toCanvasMenu(
  options: readonly Pick<
    MenuOption,
    'label' | 'action' | 'submenu' | 'disabled'
  >[]
): IContextMenuValue[] {
  return options.map(({ label = '', action, submenu, disabled }) =>
    submenu
      ? {
          content: label,
          disabled,
          has_submenu: true,
          submenu: { options: toCanvasMenu(submenu) }
        }
      : { content: label, callback: action }
  )
}

/** The named-link slot options as classic canvas menu entries, prompting with the canvas. */
export function getNamedLinkCanvasMenu(
  canvas: LinkRenameHost,
  graph: LGraph,
  slot: SlotRef & { direction: SlotDirection },
  event: CanvasPointerEvent
): IContextMenuValue[] {
  return toCanvasMenu(
    getNamedLinkSlotOptions(
      canvas,
      graph,
      slot,
      (current) =>
        new Promise((resolve) =>
          canvas.prompt(t('contextMenu.Name Output'), current, resolve, event)
        )
    )
  )
}
