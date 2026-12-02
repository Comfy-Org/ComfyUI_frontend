import { resolveNodeDefText, st, te } from '@/i18n'
import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import type {
  IContextMenuOptions,
  IContextMenuValue,
  INodeInputSlot,
  IWidget
} from '@/lib/litegraph/src/litegraph'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'

export function translateContextMenuItems(
  values: readonly (IContextMenuValue | string | null)[] | undefined,
  options: IContextMenuOptions
) {
  if (!values) return
  const reInput = /Convert (.*) to input/
  const reWidget = /Convert (.*) to widget/
  const cvt = st('contextMenu.Convert ', 'Convert ')
  const tinp = st('contextMenu. to input', ' to input')
  const twgt = st('contextMenu. to widget', ' to widget')
  for (const value of values) {
    if (typeof value === 'string') continue

    translateContextMenuItems(value?.submenu?.options, options)
    if (!value?.content) continue
    if (te(`contextMenu.${value.content}`)) {
      value.content = st(`contextMenu.${value.content}`, value.content)
    }

    const extraInfo = (options.extra || options.parentMenu?.options.extra) as
      | { inputs?: INodeInputSlot[]; widgets?: IWidget[] }
      | undefined
    const inputs = extraInfo?.inputs ?? []
    const widgets = extraInfo?.widgets ?? []
    const labelFor = (name: string) =>
      inputs.find((input) => input.name === name)?.label ??
      widgets.find((widget) => widget.name === name)?.label ??
      name
    const matchInput = value.content.match(reInput)
    if (matchInput) {
      value.content = cvt + labelFor(matchInput[1]) + tinp
      continue
    }
    const matchWidget = value.content.match(reWidget)
    if (matchWidget) {
      value.content = cvt + labelFor(matchWidget[1]) + twgt
    }
  }
}

/** Translates litegraph menus and adds extension menu items through the graph menu hooks. */
export const useContextMenuTranslation = () => {
  legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

  graphMenuHooks.canvasMenuItems = (canvas) =>
    useApp().collectCanvasMenuItems(canvas)
  graphMenuHooks.nodeMenuItems = (node) => useApp().collectNodeMenuItems(node)
  graphMenuHooks.prepareMenu = (values, options) => {
    if (options.title)
      options.title = resolveNodeDefText('display_name', options.title)
    translateContextMenuItems(values, options)
  }
}
