import { parseWithSchema } from './schema'
import type {
  CommandToken,
  ComponentTarget,
  ComponentToken,
  DefineCommandOptions,
  DefineComponentOptions,
  DefineNodeSpecOptions,
  DefineSettingOptions,
  DefineStorageOptions,
  ExternalSchema,
  ExtSchema,
  JsonValue,
  NodeSpec,
  SettingDefinition,
  SettingToken,
  StorageToken
} from './types'

/** Declares a strongly typed component token backed by a single schema. */
export function defineComponent<
  T = JsonValue,
  Target extends ComponentTarget = 'node',
  Persist extends boolean = true
>(
  key: string,
  options: DefineComponentOptions<T, Target, Persist>
): ComponentToken<T, Target, Persist> {
  const persist = (options.persist ?? true) as Persist
  return Object.freeze({
    key,
    target: options.target,
    persist,
    schema: options.schema,
    migrateLegacy: options.migrateLegacy,
    parse: (raw: unknown) => parseWithSchema(options.schema, raw)
  })
}

export function defineCommand(
  id: string,
  options: DefineCommandOptions
): CommandToken {
  return Object.freeze({
    __tokenKind: 'CommandToken',
    id,
    label: options.label,
    keybinding: options.keybinding,
    scope: options.scope
  })
}

function resolveSettingDefault<T extends string | number | boolean>(
  schema: ExtSchema<T>
): T {
  if (schema.defaultValue !== undefined) return schema.defaultValue
  if (schema.kind === 'boolean') return false as T
  if (schema.kind === 'number') return 0 as T
  return '' as T
}

function resolveSettingType<T extends string | number | boolean>(
  schema: ExtSchema<T>
): SettingDefinition['type'] {
  if (schema.kind === 'boolean') return 'boolean'
  if (schema.kind === 'enum') return 'combo'
  if (schema.kind === 'number') {
    const hasBounds =
      schema.meta?.min !== undefined && schema.meta.max !== undefined
    return hasBounds ? 'slider' : 'number'
  }
  return 'text'
}

function resolveSettingAttrs(
  meta: ExtSchema['meta']
): SettingDefinition['attrs'] {
  if (!meta) return undefined
  if (
    meta.min === undefined &&
    meta.max === undefined &&
    meta.step === undefined
  ) {
    return undefined
  }
  return { min: meta.min, max: meta.max, step: meta.step }
}

export function defineSetting<T extends string | number | boolean>(
  id: string,
  schema: ExtSchema<T> & { readonly defaultValue?: T },
  extra?: DefineSettingOptions
): SettingToken<T> {
  const meta = schema.meta
  const defaultValue = resolveSettingDefault(schema)
  const definition: SettingDefinition = {
    id,
    name: extra?.name ?? meta?.name ?? id,
    type: resolveSettingType(schema),
    defaultValue,
    tooltip: extra?.tooltip ?? meta?.tooltip,
    category: extra?.category ?? meta?.category,
    options: meta?.options,
    attrs: resolveSettingAttrs(meta)
  }

  return Object.freeze({
    __tokenKind: 'SettingToken',
    id,
    defaultValue,
    definition,
    schema
  })
}

export function defineStorage<T>(
  path: string,
  schema: ExternalSchema<T>,
  options: DefineStorageOptions<T>
): StorageToken<T> {
  return Object.freeze({
    __tokenKind: 'StorageToken',
    path,
    defaultValue: options.default,
    schema,
    parse: (raw: unknown) => parseWithSchema(schema, raw)
  })
}

export function defineNodeSpec<
  const TType extends string,
  TWidgets extends Record<string, ExtSchema>
>(
  type: TType,
  spec: DefineNodeSpecOptions<TWidgets>
): NodeSpec<TWidgets, TType> {
  return Object.freeze({
    __tokenKind: 'NodeSpec',
    type,
    widgets: spec.widgets,
    inputs: spec.inputs,
    outputs: spec.outputs
  })
}
