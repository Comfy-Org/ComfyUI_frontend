const WIDGET_ITEMS = 'widgets'
const EXTENSION_ITEMS = 'extensions'

export const NODE_MENU_SECTIONS = {
  slot: [
    'goToSetter',
    'goToGetters',
    'goToLinkedNode',
    'hideSlotLinks',
    'showSlotLinks',
    'disconnectSlotLinks',
    'nameOutput',
    'connectNamedOutput',
    'connectToInput',
    'makeSetter',
    'removeOutputName',
  ],
  media: [
    'openImage',
    'maskEditor',
    'copyImage',
    'pasteImage',
    'saveImage',
    'previewResolution',
    'downloadImages',
    'howItWasMade',
  ],
  selection: ['rename', 'copy', 'duplicate'],
  actions: [
    'runBranch',
    'pin',
    'bypass',
    'groupAlways',
    'groupNever',
    'groupBypass',
  ],
  structure: [
    'convertSubgraph',
    'addSubgraphToLibrary',
    'unpackSubgraph',
    'convertToNamedLinks',
    'frameNodes',
    'align',
    'distribute',
    'tidyUp',
    'fitGroup',
    'collapse',
    'fitHeight',
  ],
  properties: ['nodeInfo', 'propertiesPanel', 'shape', 'color', 'advanced'],
  legacy: ['editSubgraphWidgets', 'copyClipspace', 'pasteClipspace'],
  widgets: [WIDGET_ITEMS],
  delete: ['delete'],
} as const

type CoreNodeMenuEntry =
  (typeof NODE_MENU_SECTIONS)[keyof typeof NODE_MENU_SECTIONS][number]

type ClassicOnlyEntry = 'mode' | 'properties'

type NodeMenuEntry =
  | CoreNodeMenuEntry
  | ClassicOnlyEntry
  | typeof EXTENSION_ITEMS

export type NodeMenuItemId =
  | Exclude<CoreNodeMenuEntry, typeof WIDGET_ITEMS>
  | ClassicOnlyEntry
  | `widget:${string}`

/** Named groups of node menu entries, in display order, ending with the Delete group. Without an `extensions` entry, extension items get their own headed group before Delete. */
export type NodeMenuLayout = Record<string, readonly NodeMenuEntry[]> & {
  delete: readonly NodeMenuEntry[]
}

/** A label i18n key, or one key per state for an item that toggles. */
type NodeMenuLabel = string | { off: string; on: string }

/** How the node menu orders and names its core items. */
export interface NodeMenuProfile {
  layout: NodeMenuLayout
  labels?: Partial<Record<NodeMenuItemId, NodeMenuLabel>>
  /** Whether items show icons and shortcut hints. */
  decorations?: boolean
}

/** The node menu order the litegraph renderer uses under the automatic style. */
export const LITEGRAPH_NODE_MENU_SECTIONS = {
  slot: NODE_MENU_SECTIONS.slot,
  media: NODE_MENU_SECTIONS.media,
  header: [
    WIDGET_ITEMS,
    'convertSubgraph',
    'addSubgraphToLibrary',
    'unpackSubgraph',
    'convertToNamedLinks',
    'propertiesPanel',
    'advanced',
    'nodeInfo',
  ],
  node: ['rename', 'fitHeight', 'collapse', 'pin', 'color', 'shape'],
  actions: [
    'runBranch',
    'bypass',
    'groupAlways',
    'groupNever',
    'groupBypass',
    'copyClipspace',
    'pasteClipspace',
    'copy',
    'duplicate',
  ],
  structure: ['frameNodes', 'align', 'distribute', 'tidyUp', 'fitGroup'],
  legacy: ['editSubgraphWidgets'],
  delete: ['delete'],
} as const satisfies NodeMenuLayout

/** The exact order and wording of litegraph's original node menu; items it never had are left out. */
export const CLASSIC_NODE_MENU: NodeMenuProfile = {
  layout: {
    header: [
      WIDGET_ITEMS,
      EXTENSION_ITEMS,
      'editSubgraphWidgets',
      'unpackSubgraph',
      'openImage',
      'copyImage',
      'saveImage',
      'convertSubgraph',
      'properties',
      'propertiesPanel',
    ],
    node: [
      'rename',
      'mode',
      'fitHeight',
      'collapse',
      'advanced',
      'pin',
      'color',
      'shape',
    ],
    actions: [
      'bypass',
      'copyClipspace',
      'pasteClipspace',
      'maskEditor',
      'duplicate',
      'align',
      'distribute',
    ],
    delete: ['delete'],
  },
  labels: {
    rename: 'contextMenu.Title',
    fitHeight: 'contextMenu.Resize',
    collapse: { off: 'contextMenu.Collapse', on: 'contextMenu.Expand' },
    color: 'contextMenu.Colors',
    shape: 'contextMenu.Shapes',
    bypass: 'contextMenu.Bypass',
    maskEditor: 'contextMenu.Open in MaskEditor Image Canvas',
    duplicate: 'contextMenu.Clone',
    delete: 'contextMenu.Remove',
  },
  decorations: false,
}

/** Whether a layout entry stands for the clicked widget's items rather than one item. */
export function isWidgetItems(
  entry: NodeMenuEntry,
): entry is typeof WIDGET_ITEMS {
  return entry === WIDGET_ITEMS
}

/** Whether a layout entry marks where extension items go. */
export function isExtensionItems(
  entry: NodeMenuEntry,
): entry is typeof EXTENSION_ITEMS {
  return entry === EXTENSION_ITEMS
}

const callbackIds = new WeakMap<object, NodeMenuItemId>()

export function markNodeMenuCallback<T extends object>(
  callback: T,
  id: NodeMenuItemId,
): T {
  callbackIds.set(callback, id)
  return callback
}

export function getNodeMenuCallbackId(
  callback: object,
): NodeMenuItemId | undefined {
  return callbackIds.get(callback)
}
