import { getExtensionMenuSection } from '@/lib/litegraph/src/types/nodeMenu'
import { resolveNodeDefText, st, t, te } from '@/i18n'
import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import type {
  IContextMenuOptions,
  IContextMenuValue,
  INodeInputSlot,
  IWidget
} from '@/lib/litegraph/src/litegraph'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  getCanvasRepairItems,
  getNodeRepairItems,
  toLitegraphRepairSection
} from '@/platform/graphRepair/repairMenu'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { markNodeMenuCallback } from '@/renderer/extensions/graphContextMenu/nodeMenu'
import { useApp } from '@/scripts/appInstance'

import { withAddNodeSearch } from './addNodeMenu'
import {
  projectLegacyMenu,
  legacyNodeMenuItemId,
  toLegacyNodeMenu
} from './nodeMenuBoundary'
import { showGraphMenuItems, linkMenuOptions } from './useMoreOptionsMenu'

const translatedItems = new WeakSet<IContextMenuValue>()

export function translateContextMenuItems(
  values: readonly (IContextMenuValue | string | null)[] | undefined,
  options: IContextMenuOptions
) {
  if (!values) return
  for (const value of values) {
    if (typeof value !== 'object' || value === null) continue
    if (translatedItems.has(value)) continue
    translatedItems.add(value)

    translateContextMenuItems(value.submenu?.options, options)
    if (value.content)
      value.content = translateMenuLabel(value.content, options)
  }
}

function translateMenuLabel(content: string, options: IContextMenuOptions) {
  const label = te(`contextMenu.${content}`)
    ? st(`contextMenu.${content}`, content)
    : content

  const extraInfo = (options.extra || options.parentMenu?.options.extra) as
    | { inputs?: INodeInputSlot[]; widgets?: IWidget[] }
    | undefined
  const labelFor = (name: string) =>
    extraInfo?.inputs?.find((input) => input.name === name)?.label ??
    extraInfo?.widgets?.find((widget) => widget.name === name)?.label ??
    name
  const cvt = st('contextMenu.Convert ', 'Convert ')

  const matchInput = label.match(/Convert (.*) to input/)
  if (matchInput)
    return (
      cvt + labelFor(matchInput[1]) + st('contextMenu. to input', ' to input')
    )

  const matchWidget = label.match(/Convert (.*) to widget/)
  if (matchWidget)
    return (
      cvt +
      labelFor(matchWidget[1]) +
      st('contextMenu. to widget', ' to widget')
    )

  return label
}

function getCoreReplacementMenuOption(canvas: LGraphCanvas, node: LGraphNode) {
  if (canvas.state.readOnly || node.graph !== canvas.graph) return null
  const selected = canvas.selectedItems.has(node)
    ? [...canvas.selectedItems].filter((item) => item instanceof LGraphNode)
    : [node]
  const store = useNodeReplacementStore()
  if (!selected.some((item) => store.getInstalledNodeReplacement(item)))
    return null
  return {
    id: 'replaceWithCoreEquivalent' as const,
    label: t(
      selected.length > 1
        ? 'nodeReplacement.replaceSelectedWithCoreEquivalents'
        : 'nodeReplacement.replaceWithCoreEquivalent'
    ),
    action: () => {
      useNodeReplacement().replaceInstalledNodes(selected)
    }
  }
}

function coreReplacementMenuItems(node: LGraphNode): IContextMenuValue[] {
  const canvas = useCanvasStore().canvas
  const replacement = canvas && getCoreReplacementMenuOption(canvas, node)
  if (!replacement) return []
  return [
    {
      content: replacement.label,
      callback: markNodeMenuCallback(replacement.action, replacement.id)
    }
  ]
}

function nodeRepairSection(node: LGraphNode): (IContextMenuValue | null)[] {
  const canvas = useCanvasStore().canvas
  if (!canvas) return []
  return toLitegraphRepairSection(getNodeRepairItems(canvas, node))
}

/** Installs the graph menu hooks: translation, extension and Repair menu items, and showing litegraph menus in the Vue menu. */
export const useContextMenuTranslation = () => {
  legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

  graphMenuHooks.canvasMenuItems = (canvas) => [
    ...useApp().collectCanvasMenuItems(canvas),
    ...toLitegraphRepairSection(getCanvasRepairItems(canvas))
  ]
  graphMenuHooks.linkMenuItems = (canvas, link) =>
    toLegacyNodeMenu<string>(linkMenuOptions(canvas, link), '')
  graphMenuHooks.nodeMenuItems = (node, options) => {
    const items = useApp().collectNodeMenuItems(node)
    insertExtensionSections(
      options,
      items.filter((item) => getExtensionMenuSection(item) !== undefined)
    )
    return [
      ...coreReplacementMenuItems(node),
      ...items.filter((item) => getExtensionMenuSection(item) === undefined),
      ...nodeRepairSection(node)
    ]
  }
  graphMenuHooks.prepareMenu = (values, options) => {
    if (options.title)
      options.title = resolveNodeDefText('display_name', options.title)
    translateContextMenuItems(values, options)
  }
  graphMenuHooks.showMenu = (values, options) =>
    !!options.event &&
    showGraphMenuItems(
      projectLegacyMenu(withAddNodeSearch(values, options.event), options),
      options.event,
      options.title
    )
}

function insertExtensionSections(
  options: (IContextMenuValue | null)[],
  sectioned: readonly IContextMenuValue[]
): void {
  if (!sectioned.length) return
  const remove = options.findIndex(
    (option) =>
      !!option &&
      (option.callback === LGraphCanvas.onMenuNodeRemove ||
        legacyNodeMenuItemId(option) === 'delete')
  )
  const before =
    remove > 0 && options[remove - 1] === null
      ? remove - 1
      : remove !== -1
        ? remove
        : options.length
  const block = sectioned.flatMap((entry, index) =>
    index > 0 &&
    getExtensionMenuSection(sectioned[index - 1]) !==
      getExtensionMenuSection(entry)
      ? [null, entry]
      : [entry]
  )
  const opening = before > 0 && options[before - 1] !== null ? [null] : []
  const closing = options[before] === null ? [] : [null]
  options.splice(before, 0, ...opening, ...block, ...closing)
}
