export const NODE_MENU_SECTIONS = {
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
    'frameNodes',
    'align',
    'distribute',
    'tidyUp',
    'fitGroup',
    'collapse'
  ],
  properties: ['nodeInfo', 'shape', 'color', 'advanced'],
  legacy: ['editSubgraphWidgets', 'pasteClipspace'],
  delete: ['delete']
} as const

export type NodeMenuItemId =
  | (typeof NODE_MENU_SECTIONS)[keyof typeof NODE_MENU_SECTIONS][number]
  | `widget:${string}`

const callbackIds = new WeakMap<object, NodeMenuItemId | null>()

export function markNodeMenuCallback<T extends object>(
  callback: T,
  id: NodeMenuItemId | null
): T {
  callbackIds.set(callback, id)
  return callback
}

export function getNodeMenuCallbackId(
  callback: object
): NodeMenuItemId | null | undefined {
  return callbackIds.get(callback)
}

const extensionSections = new WeakMap<object, string>()

/** Puts a pack's entry in a section of the menu's extension area: a section's entries sit together, with a divider between sections. */
export function markExtensionMenuSection<T extends object>(
  entry: T,
  section: string
): T {
  extensionSections.set(entry, section)
  return entry
}

export function getExtensionMenuSection(entry: object): string | undefined {
  return extensionSections.get(entry)
}
