import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

export interface WidgetAugmentationTarget {
  nodeType: string
  widgetName: string
}

/**
 * The widget an augmentation is asked about. `nodeLocator`, when the host
 * knows it, finds the widget's node through
 * `extensionManager.workflow.nodeLocatorIdToNode`.
 */
export interface AugmentedWidget extends WidgetAugmentationTarget {
  nodeLocator?: NodeLocatorId
}

type WidgetAugmentationSelector =
  | WidgetAugmentationTarget
  | ((widget: AugmentedWidget) => boolean)

export type TextSuggestion = {
  label: string
  insert: string
}

export type PathSuggestion = {
  label: string
  value: string
  kind: 'directory' | 'file'
}

export type PathSuggestions =
  | { status: 'ready'; items: readonly PathSuggestion[] }
  | { status: 'unavailable' }

export type PathCompletion = {
  id: string
  target: WidgetAugmentationSelector
  kind: 'path-completion'
  suggest: (
    value: string,
    options: {
      signal: AbortSignal
      showAllFiles: boolean
      widget: AugmentedWidget
    }
  ) => Promise<PathSuggestions>
  parent: (value: string) => string
}

export type WidgetAugmentation = {
  id: string
  target: WidgetAugmentationSelector
} & (
  | {
      kind: 'text-completion'
      /**
       * Non-empty string of characters whose last occurrence before the caret
       * starts the query; defaults to `,;` and newline.
       */
      delimiters?: string
      /**
       * Positive integer: the code points a query needs before `suggest` is
       * asked; defaults to 2. May be 0 only with `openOnClick`.
       */
      minQueryLength?: number
      /** Also asks `suggest` when the textarea is clicked; defaults to false. */
      openOnClick?: boolean
      /**
       * Suggests replacements for the query. A string shows and inserts
       * itself; an item shows `label` and inserts `insert`.
       */
      suggest: (
        query: string,
        options: { widget: AugmentedWidget; textAfter: string }
      ) => readonly (string | TextSuggestion)[]
    }
  | {
      kind: 'hint'
      text: (value: string) => string
    }
  | {
      kind: 'text-action'
      label: string
      transform: (value: string, options: { widget: AugmentedWidget }) => string
    }
  | PathCompletion
)

function isWidgetAugmentationTarget(
  target: unknown
): target is WidgetAugmentationTarget {
  return (
    typeof target === 'object' &&
    target !== null &&
    'nodeType' in target &&
    typeof target.nodeType === 'string' &&
    'widgetName' in target &&
    typeof target.widgetName === 'string'
  )
}

function isWidgetAugmentationSelector(
  target: unknown
): target is WidgetAugmentationSelector {
  return typeof target === 'function' || isWidgetAugmentationTarget(target)
}

function isValidDelimiters(delimiters: unknown): boolean {
  return (
    delimiters === undefined ||
    (typeof delimiters === 'string' && delimiters.length > 0)
  )
}

function isValidMinQueryLength(length: unknown, openOnClick: unknown): boolean {
  return (
    length === undefined ||
    (typeof length === 'number' &&
      Number.isInteger(length) &&
      (length > 0 || (length === 0 && openOnClick === true)))
  )
}

function isTextCompletion(value: object): boolean {
  const {
    suggest,
    delimiters,
    minQueryLength,
    openOnClick
  }: {
    suggest?: unknown
    delimiters?: unknown
    minQueryLength?: unknown
    openOnClick?: unknown
  } = value
  return (
    typeof suggest === 'function' &&
    isValidDelimiters(delimiters) &&
    (openOnClick === undefined || typeof openOnClick === 'boolean') &&
    isValidMinQueryLength(minQueryLength, openOnClick)
  )
}

export function isWidgetAugmentation(
  value: unknown
): value is WidgetAugmentation {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('target' in value) ||
    !isWidgetAugmentationSelector(value.target) ||
    !('kind' in value)
  )
    return false
  switch (value.kind) {
    case 'path-completion':
      return (
        'suggest' in value &&
        typeof value.suggest === 'function' &&
        'parent' in value &&
        typeof value.parent === 'function'
      )
    case 'text-completion':
      return isTextCompletion(value)
    case 'hint':
      return 'text' in value && typeof value.text === 'function'
    case 'text-action':
      return (
        'label' in value &&
        typeof value.label === 'string' &&
        'transform' in value &&
        typeof value.transform === 'function'
      )
    default:
      return false
  }
}
