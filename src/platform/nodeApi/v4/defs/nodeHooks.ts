import {
  callOutOfTurn,
  invalidArgument
} from '@/platform/nodeApi/shared/invalidArgument'
import type {
  ConnectCandidate,
  ConnectionChangeEvent,
  DraggedFile,
  ExecutionResult,
  NodeCreatedEvent,
  NodeDef,
  NodeDefBuilder,
  NodeHandle,
  PreviewFrame,
  PromptInputProjection,
  PropertyChangeEvent,
  PropertyValidation,
  Supplier
} from '@/platform/nodeApi/v4/types'
import type { IssuedPack } from '@/platform/nodeApi/v4/packs'
import { checkedWidgetDef } from '@/platform/nodeApi/v4/widgets/widgetDef'
import { checkedMenuItem } from './nodeMenu'
import { checkedReadable } from '@/platform/nodeApi/shared/readableInput'
import { callListener } from '@/platform/nodeApi/shared/listeners'
import {
  checkedSerializeChoice,
  userContentRefusal
} from '@/platform/nodeApi/shared/serializeWidgets'
import { asking } from '@/platform/nodeApi/v4/edit/questionHooks'
import type { CheckedMenuItem } from './nodeMenu'

export type SavedViewOf = (packId: string) => Readonly<Record<string, unknown>>

interface PackFields {
  readonly pack: string
  readonly fields: unknown
}

export interface HookCallbacks {
  onCreated: (node: NodeHandle, event: NodeCreatedEvent) => void
  onConfigured: (node: NodeHandle, savedFor: SavedViewOf) => void
  onRemoved: (node: NodeHandle) => void
  onExecuted: (node: NodeHandle, result: ExecutionResult) => void
  onSerialize: (node: NodeHandle) => PackFields
  onResized: (
    node: NodeHandle,
    size: Readonly<{ width: number; height: number }>
  ) => void
  onConnectionsChanged: (node: NodeHandle, event: ConnectionChangeEvent) => void
  canConnect: (node: NodeHandle, candidate: ConnectCandidate) => boolean
  validateProperty: (
    node: NodeHandle,
    change: PropertyChangeEvent
  ) => PropertyValidation
  onPropertyChanged: (node: NodeHandle, event: PropertyChangeEvent) => void
  onHover: (node: NodeHandle, hovering: boolean) => void
  onDoubleClick: (node: NodeHandle) => void
  canDrop: (node: NodeHandle, file: DraggedFile) => boolean
  onDrop: DropHandler
  addMenuItem: CheckedMenuItem
  setSerializeWidgets: boolean
  setSupply: Supplier
  onPromptSerialize: (node: NodeHandle) => PromptInputProjection | void
  onPreview: (node: NodeHandle, frame: PreviewFrame) => void
}

/** An `onDrop` with the `canDrop` answers of the builder that added it, which pick the files it gets. */
interface DropHandler {
  takes(node: NodeHandle, file: DraggedFile): boolean
  handle(node: NodeHandle, file: File): unknown
}

export type HookName = keyof HookCallbacks

export const HOOK_NAMES = [
  'onCreated',
  'onConfigured',
  'onRemoved',
  'onExecuted',
  'onSerialize',
  'onResized',
  'onConnectionsChanged',
  'canConnect',
  'validateProperty',
  'onPropertyChanged',
  'onHover',
  'onDoubleClick',
  'canDrop',
  'onDrop',
  'addMenuItem',
  'setSerializeWidgets',
  'setSupply',
  'onPromptSerialize',
  'onPreview'
] as const satisfies readonly HookName[]

/** The callbacks one extension added to one type, by hook, in the order it added them. */
export type HookCallbackLists = { readonly [K in HookName]: HookCallbacks[K][] }

/** A callback with the application that added it, which identifies it while that application stays. */
export interface HookEntry<K extends HookName> {
  readonly application: object
  readonly callback: HookCallbacks[K]
}

interface OpenBuilder {
  readonly builder: NodeDefBuilder
  readonly callbacks: HookCallbackLists
  close(): void
}

/** What a builder knows of the type it extends beyond its definition. */
export interface BuiltType {
  readonly def: NodeDef
  /** True if the type says its widget values are the user's content. */
  readonly widgetsHoldUserContent: boolean
}

export function createNodeDefBuilder(
  { def, widgetsHoldUserContent }: BuiltType,
  pack: IssuedPack
): OpenBuilder {
  const callbacks: HookCallbackLists = {
    onCreated: [],
    onConfigured: [],
    onRemoved: [],
    onExecuted: [],
    onSerialize: [],
    onResized: [],
    onConnectionsChanged: [],
    canConnect: [],
    validateProperty: [],
    onPropertyChanged: [],
    onHover: [],
    onDoubleClick: [],
    canDrop: [],
    onDrop: [],
    addMenuItem: [],
    setSerializeWidgets: [],
    setSupply: [],
    onPromptSerialize: [],
    onPreview: []
  }
  let open = true
  const takers: HookCallbacks['canDrop'][] = []

  function adder<K extends HookName, Given>(
    name: K,
    checked: (value: Given) => HookCallbacks[K],
    member: string = name
  ) {
    return (value: Given): void => {
      if (!open) {
        throw callOutOfTurn(member, 'inside the callback given to extend')
      }
      callbacks[name].push(checked(value))
    }
  }

  function hook<
    K extends Exclude<
      HookName,
      'addMenuItem' | 'setSerializeWidgets' | 'canDrop' | 'onDrop'
    >
  >(name: K) {
    return adder(name, (callback: HookCallbacks[K]) =>
      checkedHook(name, callback)
    )
  }

  const builder: NodeDefBuilder = Object.freeze({
    def,
    onCreated: hook('onCreated'),
    onConfigured: adder(
      'onConfigured',
      (callback: Parameters<NodeDefBuilder['onConfigured']>[0]) => {
        const configured = checkedHook('onConfigured', callback)
        return (node, savedFor) => configured(node, savedFor(pack.packId.id))
      }
    ),
    onRemoved: hook('onRemoved'),
    onExecuted: hook('onExecuted'),
    onSerialize: adder(
      'onSerialize',
      (callback: Parameters<NodeDefBuilder['onSerialize']>[0]) => {
        const serialize = checkedHook('onSerialize', callback)
        return (node) => ({ pack: pack.packId.id, fields: serialize(node) })
      }
    ),
    onResized: hook('onResized'),
    onConnectionsChanged: hook('onConnectionsChanged'),
    canConnect: adder('canConnect', (callback: HookCallbacks['canConnect']) => {
      const checked = checkedHook('canConnect', callback)
      return (node, candidate) =>
        asking('canConnect', pack.packId.id, () => checked(node, candidate))
    }),
    validateProperty: adder(
      'validateProperty',
      (callback: HookCallbacks['validateProperty']) => {
        const checked = checkedHook('validateProperty', callback)
        return (node, change) =>
          asking('validateProperty', pack.packId.id, () =>
            checked(node, change)
          )
      }
    ),
    onPropertyChanged: hook('onPropertyChanged'),
    onHover: hook('onHover'),
    onDoubleClick: hook('onDoubleClick'),
    canDrop: adder('canDrop', (callback: HookCallbacks['canDrop']) => {
      const checked = checkedHook('canDrop', callback)
      const asked: HookCallbacks['canDrop'] = (node, file) =>
        asking('canDrop', pack.packId.id, () => checked(node, file))
      takers.push(asked)
      return asked
    }),
    onDrop: adder(
      'onDrop',
      (callback: Parameters<NodeDefBuilder['onDrop']>[0]): DropHandler => ({
        takes: (node, file) =>
          takers.some(
            (canDrop) =>
              callListener('canDrop', () => canDrop(node, file)) === true
          ),
        handle: checkedHook('onDrop', callback)
      })
    ),
    addMenuItem: adder('addMenuItem', (item: unknown) =>
      checkedReadable('addMenuItem', 'a menu item object', item, (given) =>
        checkedMenuItem(given, pack)
      )
    ),
    setSerializeWidgets: adder('setSerializeWidgets', (serialize: unknown) => {
      const types = checkedSerializeChoice(
        'setSerializeWidgets',
        def.type,
        serialize
      )
      const refusal = userContentRefusal(
        'setSerializeWidgets',
        types,
        { serialize: serialize === true },
        () => widgetsHoldUserContent
      )
      if (refusal) throw refusal
      return serialize === true
    }),
    addWidget: adder('onCreated', widgetAdder, 'addWidget'),
    hideWidget: adder('onCreated', widgetHider, 'hideWidget'),
    setSupply: hook('setSupply'),
    onPromptSerialize: hook('onPromptSerialize'),
    onPreview: hook('onPreview')
  })

  return {
    builder,
    callbacks,
    close() {
      open = false
    }
  }
}

function checkedHook<T>(name: string, callback: T): T {
  if (typeof callback !== 'function') {
    throw invalidArgument(name, 'a function to call', callback)
  }
  return callback
}

/** A callback that adds the widget `def` describes to each node made. */
function widgetAdder(def: unknown): HookCallbacks['onCreated'] {
  const checked = checkedWidgetDef(def, 'addWidget')
  return (node) => {
    node.widgets.add(checked)
  }
}

/** A callback that hides the widget named `name` on each node made. */
function widgetHider(name: unknown): HookCallbacks['onCreated'] {
  if (typeof name !== 'string') {
    throw invalidArgument('hideWidget', 'a widget name', name)
  }
  return (node) => node.widgets.get(name)?.setHidden(true)
}
