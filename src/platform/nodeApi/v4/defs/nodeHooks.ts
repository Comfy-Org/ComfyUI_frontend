import {
  callOutOfTurn,
  invalidArgument
} from '@/platform/nodeApi/shared/invalidArgument'
import type {
  BeforeConnectEvent,
  ConnectionChangeEvent,
  DraggedFile,
  ExecutionResult,
  NodeCreatedEvent,
  NodeDef,
  NodeDefBuilder,
  NodeHandle,
  PropertyChangeEvent
} from '@/platform/nodeApi/v4/types'
import type { IssuedPack } from '@/platform/nodeApi/v4/packs'
import { checkedMenuItem } from './nodeMenu'
import { checkedReadable } from '@/platform/nodeApi/shared/readableInput'
import { callListener } from '@/platform/nodeApi/shared/listeners'
import type { CheckedMenuItem } from './nodeMenu'

/** A frozen copy of the saved node's own fields with the saved entry of the pack with id `packId`, and no other pack's. */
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
  onBeforeConnect: (
    node: NodeHandle,
    event: BeforeConnectEvent
  ) => boolean | void
  onBeforePropertyChange: (
    node: NodeHandle,
    event: PropertyChangeEvent
  ) => unknown
  onPropertyChanged: (node: NodeHandle, event: PropertyChangeEvent) => void
  onHover: (node: NodeHandle, hovering: boolean) => void
  onDoubleClick: (node: NodeHandle) => void
  canDrop: (node: NodeHandle, file: DraggedFile) => boolean
  onDrop: DropHandler
  addMenuItem: CheckedMenuItem
  setSerializeWidgets: boolean
}

/** An `onDrop` with the `canDrop` answers of the builder that added it, which pick the files it gets. */
export interface DropHandler {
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
  'onBeforeConnect',
  'onBeforePropertyChange',
  'onPropertyChanged',
  'onHover',
  'onDoubleClick',
  'canDrop',
  'onDrop',
  'addMenuItem',
  'setSerializeWidgets'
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
    onBeforeConnect: [],
    onBeforePropertyChange: [],
    onPropertyChanged: [],
    onHover: [],
    onDoubleClick: [],
    canDrop: [],
    onDrop: [],
    addMenuItem: [],
    setSerializeWidgets: []
  }
  let open = true
  const takers: HookCallbacks['canDrop'][] = []

  function adder<K extends HookName, Given>(
    name: K,
    checked: (value: Given) => HookCallbacks[K]
  ) {
    return (value: Given): void => {
      if (!open) {
        throw callOutOfTurn(name, 'inside the callback given to extend')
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
    onBeforeConnect: hook('onBeforeConnect'),
    onBeforePropertyChange: hook('onBeforePropertyChange'),
    onPropertyChanged: hook('onPropertyChanged'),
    onHover: hook('onHover'),
    onDoubleClick: hook('onDoubleClick'),
    canDrop: adder('canDrop', (callback: HookCallbacks['canDrop']) => {
      const checked = checkedHook('canDrop', callback)
      takers.push(checked)
      return checked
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
      checkedReadable(
        'addMenuItem',
        'a menu item object',
        item,
        checkedMenuItem
      )
    ),
    setSerializeWidgets: adder('setSerializeWidgets', (serialize: unknown) => {
      if (typeof serialize !== 'boolean') {
        throw invalidArgument('setSerializeWidgets', 'a boolean', serialize)
      }
      if (!serialize && widgetsHoldUserContent) {
        throw invalidArgument(
          'setSerializeWidgets',
          'a type whose widget values are not the user’s content, to stop saving them',
          def.type
        )
      }
      return serialize
    })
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
