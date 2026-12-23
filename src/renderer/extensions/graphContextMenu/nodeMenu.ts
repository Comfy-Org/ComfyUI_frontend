const WIDGET_ITEMS = 'widgets'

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
  ],
  selection: ['rename', 'copy', 'duplicate'],
  actions: [
    'runBranch',
    'replaceWithCoreEquivalent',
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

type NodeMenuEntry =
  (typeof NODE_MENU_SECTIONS)[keyof typeof NODE_MENU_SECTIONS][number]

export type NodeMenuItemId =
  | Exclude<NodeMenuEntry, typeof WIDGET_ITEMS>
  | `widget:${string}`

export type NodeMenuLayout = Record<string, readonly NodeMenuEntry[]> & {
  delete: readonly NodeMenuEntry[]
}

export const CLASSIC_NODE_MENU_SECTIONS = {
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
    'replaceWithCoreEquivalent',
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

export function isWidgetItems(
  entry: NodeMenuEntry,
): entry is typeof WIDGET_ITEMS {
  return entry === WIDGET_ITEMS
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
