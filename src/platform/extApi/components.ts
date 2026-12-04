import type { HostDocumentBackend } from './host'
import { toFrozenSavable } from './schema'
import type {
  ComponentRef,
  ComponentsService,
  ComponentTarget,
  ComponentToken,
  DocumentUid,
  JsonValue,
  NodeId,
  PackId,
  WidgetId
} from './types'

interface RegisteredComponentDef {
  readonly packId: PackId
  readonly key: string
  readonly target: ComponentTarget
  readonly parse: (raw: unknown) => JsonValue | undefined
  readonly migrateLegacy?: (
    legacy: Readonly<Record<string, unknown>>
  ) => JsonValue | undefined
  readonly persist: boolean
}

export interface ComponentsRegistry {
  createPackService(packId: PackId, signal: AbortSignal): ComponentsService
  getDefinition(key: string): RegisteredComponentDef | undefined
  readComponent<T extends JsonValue>(
    doc: HostDocumentBackend,
    ref: ComponentRef<T>,
    targetId: NodeId | WidgetId | DocumentUid
  ): T | undefined
  validateWrite(
    key: string,
    value: JsonValue | undefined
  ):
    | {
        readonly ok: true
        readonly parsed: JsonValue | undefined
        readonly persist: boolean
        readonly target: ComponentTarget
      }
    | { readonly ok: false; readonly message: string }
  writeComponent(
    doc: HostDocumentBackend,
    key: string,
    targetId: NodeId | WidgetId | DocumentUid,
    parsed: JsonValue | undefined,
    persist: boolean,
    target: ComponentTarget
  ): boolean
}

function isPlainObjectProto(value: object): boolean {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isPlainJsonCollection(value: object, seen: WeakSet<object>): boolean {
  if (seen.has(value)) return false
  seen.add(value)
  const entries = Array.isArray(value)
    ? value
    : isPlainObjectProto(value)
      ? Object.values(value)
      : undefined
  const valid =
    entries !== undefined &&
    entries.every((item) => isPlainJsonValue(item, seen))
  seen.delete(value)
  return valid
}

function isPlainJsonValue(
  value: unknown,
  seen = new WeakSet<object>()
): value is JsonValue {
  if (value === null) return true
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  return isPlainJsonCollection(value, seen)
}

function cloneJson<T extends JsonValue>(value: T): T {
  return toFrozenSavable(value) ?? structuredClone(value)
}

function transientStorageKey(
  docUid: DocumentUid,
  target: ComponentTarget,
  targetId: NodeId | WidgetId | DocumentUid,
  key: string
): string {
  return `${docUid}\0${target}\0${targetId}\0${key}`
}

/** Creates the dynamic Declared Schema Components registry backed by opaque host persistence. */
export function createComponentsRegistry(
  reportFailure: (packId: PackId, area: string, error: unknown) => void
): ComponentsRegistry {
  const definitions = new Map<string, RegisteredComponentDef>()
  const transientValues = new Map<string, JsonValue>()

  function getDefinition(key: string): RegisteredComponentDef | undefined {
    return definitions.get(key)
  }

  function createPackService(
    packId: PackId,
    signal: AbortSignal
  ): ComponentsService {
    return {
      define<T extends JsonValue>(def: {
        readonly key: string
        readonly target: ComponentTarget
        readonly parse: (raw: unknown) => T | undefined
        readonly migrateLegacy?: (
          legacy: Readonly<Record<string, unknown>>
        ) => T | undefined
        readonly persist?: boolean
      }): ComponentRef<T> {
        const entry: RegisteredComponentDef = {
          packId,
          key: def.key,
          target: def.target,
          parse: def.parse,
          migrateLegacy: def.migrateLegacy,
          persist: def.persist ?? true
        }
        if (!signal.aborted) {
          definitions.set(def.key, entry)
          signal.addEventListener(
            'abort',
            () => {
              if (definitions.get(def.key) === entry) {
                definitions.delete(def.key)
              }
            },
            { once: true }
          )
        }
        return {
          key: def.key,
          target: def.target
        }
      },
      register<
        T extends JsonValue,
        Target extends ComponentTarget,
        Persist extends boolean
      >(
        token: ComponentToken<T, Target, Persist>
      ): ComponentToken<T, Target, Persist> {
        const entry: RegisteredComponentDef = {
          packId,
          key: token.key,
          target: token.target,
          parse: token.parse,
          migrateLegacy: token.migrateLegacy,
          persist: token.persist
        }
        if (!signal.aborted) {
          definitions.set(token.key, entry)
          signal.addEventListener(
            'abort',
            () => {
              if (definitions.get(token.key) === entry) {
                definitions.delete(token.key)
              }
            },
            { once: true }
          )
        }
        return token
      }
    }
  }

  function safeParse(
    def: RegisteredComponentDef,
    raw: unknown
  ): JsonValue | undefined {
    try {
      const parsed = def.parse(raw)
      if (parsed === undefined) return undefined
      return isPlainJsonValue(parsed) ? cloneJson(parsed) : undefined
    } catch (error) {
      reportFailure(def.packId, `components.parse:${def.key}`, error)
      return undefined
    }
  }

  function safeMigrate(
    def: RegisteredComponentDef,
    legacy: Readonly<Record<string, unknown>>
  ): JsonValue | undefined {
    if (!def.migrateLegacy) return undefined
    try {
      const migrated = def.migrateLegacy(legacy)
      if (migrated === undefined) return undefined
      return safeParse(def, migrated)
    } catch (error) {
      reportFailure(def.packId, `components.migrateLegacy:${def.key}`, error)
      return undefined
    }
  }

  function readComponent<T extends JsonValue>(
    doc: HostDocumentBackend,
    ref: ComponentRef<T>,
    targetId: NodeId | WidgetId | DocumentUid
  ): T | undefined {
    const def = definitions.get(ref.key)
    if (!def || def.target !== ref.target) return undefined

    if (!def.persist) {
      const stored = transientValues.get(
        transientStorageKey(doc.info.uid, def.target, targetId, def.key)
      )
      return stored === undefined ? undefined : (cloneJson(stored) as T)
    }

    const raw = doc.readPersistedComponent(def.target, targetId, def.key)
    if (raw !== undefined) {
      return safeParse(def, raw) as T | undefined
    }

    if (def.migrateLegacy) {
      const legacy = doc.readLegacyFields(def.target, targetId)
      if (legacy) {
        return safeMigrate(def, legacy) as T | undefined
      }
    }

    return undefined
  }

  function validateWrite(
    key: string,
    value: JsonValue | undefined
  ):
    | {
        readonly ok: true
        readonly parsed: JsonValue | undefined
        readonly persist: boolean
        readonly target: ComponentTarget
      }
    | { readonly ok: false; readonly message: string } {
    const def = definitions.get(key)
    if (!def) {
      return {
        ok: false,
        message: `Component "${key}" is not registered`
      }
    }

    if (value === undefined) {
      return {
        ok: true,
        parsed: undefined,
        persist: def.persist,
        target: def.target
      }
    }

    const parsed = safeParse(def, value)
    if (parsed === undefined) {
      return {
        ok: false,
        message: `Invalid value for component "${key}"`
      }
    }

    return {
      ok: true,
      parsed,
      persist: def.persist,
      target: def.target
    }
  }

  function writeComponent(
    doc: HostDocumentBackend,
    key: string,
    targetId: NodeId | WidgetId | DocumentUid,
    parsed: JsonValue | undefined,
    persist: boolean,
    target: ComponentTarget
  ): boolean {
    if (!persist) {
      const tKey = transientStorageKey(doc.info.uid, target, targetId, key)
      if (parsed === undefined) {
        transientValues.delete(tKey)
      } else {
        transientValues.set(tKey, cloneJson(parsed))
      }
      return true
    }

    return doc.writePersistedComponent(
      target,
      targetId,
      key,
      parsed === undefined ? undefined : cloneJson(parsed)
    )
  }

  return {
    createPackService,
    getDefinition,
    readComponent,
    validateWrite,
    writeComponent
  }
}
