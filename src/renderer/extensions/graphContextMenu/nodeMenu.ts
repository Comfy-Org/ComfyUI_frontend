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
    'connectToOpenInputs',
    'makeSetter',
    'removeOutputName'
  ],
  media: [
    'openImage',
    'maskEditor',
    'copyImage',
    'pasteImage',
    'saveImage',
    'previewResolution',
    'downloadImages'
  ],
  selection: ['rename', 'copy', 'duplicate'],
  actions: [
    'runBranch',
    'pin',
    'bypass',
    'groupAlways',
    'groupNever',
    'groupBypass'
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
    'fitHeight'
  ],
  properties: ['nodeInfo', 'shape', 'color', 'advanced'],
  legacy: ['editSubgraphWidgets', 'pasteClipspace'],
  delete: ['delete']
} as const

export type NodeMenuItemId =
  | (typeof NODE_MENU_SECTIONS)[keyof typeof NODE_MENU_SECTIONS][number]
  | `widget:${string}`

const callbackIds = new WeakMap<object, NodeMenuItemId>()

export function markNodeMenuCallback<T extends object>(
  callback: T,
  id: NodeMenuItemId
): T {
  callbackIds.set(callback, id)
  return callback
}

export function getNodeMenuCallbackId(
  callback: object
): NodeMenuItemId | undefined {
  return callbackIds.get(callback)
}
