import { resolveNodeDefText, st, te } from '@/i18n'
import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import type {
  IContextMenuOptions,
  IContextMenuValue,
  INodeInputSlot,
  IWidget,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import { getNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import {
  getCanvasRepairItems,
  getNodeRepairItems,
  toLitegraphRepairSection
} from '@/platform/graphRepair/repairMenu'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'

import { withAddNodeSearch } from './addNodeMenu'
import { projectLegacyMenu } from './nodeMenuBoundary'
import { showGraphMenuItems } from './useMoreOptionsMenu'

const translatedItems = new WeakSet<IContextMenuValue>()

export function translateContextMenuItems(
  values: readonly (IContextMenuValue | string | null)[] | undefined,
  options: IContextMenuOptions
) {
  if (!values) return
  for (const value of values) {
    if (!value || typeof value === 'string' || translatedItems.has(value))
      continue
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

function nodeRepairSection(node: LGraphNode): (IContextMenuValue | null)[] {
  const canvas = useCanvasStore().canvas
  if (!canvas || (!node.getMenuOptions && getNodeMenuSource(canvas))) return []
  return toLitegraphRepairSection(getNodeRepairItems(canvas, node))
}

/** Installs the graph menu hooks: translation, extension menu items, and showing litegraph menus in the Vue menu. */
export const useContextMenuTranslation = () => {
  legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

  graphMenuHooks.canvasMenuItems = (canvas) => [
    ...useApp().collectCanvasMenuItems(canvas),
    ...toLitegraphRepairSection(getCanvasRepairItems(canvas))
  ]
  graphMenuHooks.nodeMenuItems = (node) => [
    ...useApp().collectNodeMenuItems(node),
    ...nodeRepairSection(node)
  ]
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
