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
  getOutputLabel,
  moveOutputNameTo,
  setOutputName
} from './namedOutputs'
import type { SlotRef } from './namedOutputs'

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
  pick: (output: SlotRef) => void
): SubMenuOption[] {
  const inputSlot = input.node.inputs[input.slot]
  const sources = graph.nodes.flatMap((node) =>
    node.outputs.flatMap((output, slot) => {
      const name = getOutputLabel(graph, { node, slot })
      return name && node.canConnectTo(input.node, inputSlot, output)
        ? [{ name, label: nodeLabel(node), action: () => pick({ node, slot }) }]
        : []
    })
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

function sameTypeOutputPicker(
  graph: LGraph,
  output: SlotRef,
  pick: (target: SlotRef) => void
): SubMenuOption[] {
  const type = String(output.node.outputs[output.slot].type)
  return graph.nodes
    .flatMap((node) =>
      node.outputs.flatMap((candidate, slot) =>
        (node !== output.node || slot !== output.slot) &&
        String(candidate.type) === type
          ? [
              {
                label: `${nodeLabel(node)} · ${slotLabel(candidate)}`,
                action: () => pick({ node, slot })
              }
            ]
          : []
      )
    )
    .sort(byLabel)
}

function picker(
  id: 'connectNamedOutput' | 'connectToInput' | 'moveOutputName',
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
          connectWithHiddenLink(host, graph, output, ref)
        )
      )
    ]
  return [
    {
      id: 'nameOutput',
      label: t('contextMenu.Name Output'),
      icon: 'icon-[lucide--tag]',
      action: async () => {
        const value = await promptName(getOutputLabel(graph, ref) ?? '')
        if (value !== null) setOutputName(host, graph, ref, value)
      }
    },
    picker(
      'connectToInput',
      t('contextMenu.Connect to Input'),
      'icon-[lucide--cable]',
      inputTargetPicker(graph, ref, (input) =>
        connectWithHiddenLink(host, graph, ref, input)
      )
    ),
    ...(getOutputLabel(graph, ref) === undefined
      ? []
      : [
          picker(
            'moveOutputName',
            t('contextMenu.Move Name To'),
            'icon-[lucide--arrow-right-left]',
            sameTypeOutputPicker(graph, ref, (target) =>
              moveOutputNameTo(host, graph, ref, target)
            )
          )
        ])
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
