import type {
  ExtSchema,
  ExternalSchema,
  InferSchema,
  JsonValue,
  SettingSchemaMeta
} from './types'

function isPlainObjectProto(value: object): boolean {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isSavableCollection(value: object, seen: WeakSet<object>): boolean {
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    const valid = value.every((item) => isSavableJsonValue(item, seen))
    seen.delete(value)
    return valid
  }
  if (!isPlainObjectProto(value)) {
    seen.delete(value)
    return false
  }
  for (const val of Object.values(value)) {
    if (!isSavableJsonValue(val, seen)) {
      seen.delete(value)
      return false
    }
  }
  seen.delete(value)
  return true
}

/**
 * Strict savable-JSON predicate (Ben Q17): rejects `NaN`, `Infinity`, functions,
 * symbols, `undefined`, cycles, and non-plain class instances that would silently
 * change or vanish on workflow save/undo.
 */
export function isSavableJsonValue(
  value: unknown,
  seen = new WeakSet<object>()
): value is JsonValue {
  if (value === null) return true
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  return isSavableCollection(value, seen)
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value
  }
  Object.freeze(value)
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreeze(child)
  }
  return value
}

/**
 * Clones and deep-freezes a savable JSON value across the host/pack boundary so
 * packs cannot mutate live host objects or leak shared mutable state (Ben Q17).
 */
export function toFrozenSavable<T extends JsonValue>(value: T): T | undefined {
  if (!isSavableJsonValue(value)) return undefined
  return deepFreeze(structuredClone(value))
}

/** Adapts an `ExtSchema`, Zod-style schema, or Standard Schema v1 into a strict parser. */
export function parseWithSchema<T extends JsonValue>(
  schema: ExternalSchema<T>,
  raw: unknown
): T | undefined {
  let result: unknown
  if ('parse' in schema && typeof schema.parse === 'function') {
    result = schema.parse(raw)
  } else if ('safeParse' in schema && typeof schema.safeParse === 'function') {
    const parsed = schema.safeParse(raw)
    result = parsed.success ? parsed.data : undefined
  } else if ('~standard' in schema) {
    const validated = schema['~standard'].validate(raw)
    result = 'value' in validated ? validated.value : undefined
  }
  if (result === undefined) return undefined
  return toFrozenSavable(result as T)
}

interface StringSchemaOptions extends SettingSchemaMeta {
  readonly default?: string
  readonly minLength?: number
  readonly maxLength?: number
}

interface NumberSchemaOptions extends SettingSchemaMeta {
  readonly default?: number
  readonly int?: boolean
}

interface BooleanSchemaOptions extends SettingSchemaMeta {
  readonly default?: boolean
}

interface EnumSchemaOptions<V extends string> extends SettingSchemaMeta {
  readonly default?: V
}

function isValidNumberValue(
  raw: unknown,
  options?: NumberSchemaOptions
): raw is number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return false
  if (options?.int && !Number.isInteger(raw)) return false
  if (options?.min !== undefined && raw < options.min) return false
  if (options?.max !== undefined && raw > options.max) return false
  return true
}

type ShapeOutput<Shape extends Record<string, ExtSchema>> = {
  readonly [K in keyof Shape]: InferSchema<Shape[K]>
}

/** Zero-dependency progressive schema builder (`t.*`) for Proposal H. */
export const t = {
  string(options?: StringSchemaOptions): ExtSchema<string> {
    return {
      kind: 'string',
      defaultValue: options?.default,
      meta: options,
      parse(raw) {
        if (typeof raw !== 'string') return undefined
        if (
          options?.minLength !== undefined &&
          raw.length < options.minLength
        ) {
          return undefined
        }
        if (
          options?.maxLength !== undefined &&
          raw.length > options.maxLength
        ) {
          return undefined
        }
        return raw
      }
    }
  },

  number(options?: NumberSchemaOptions): ExtSchema<number> {
    return {
      kind: 'number',
      defaultValue: options?.default,
      meta: options,
      parse: (raw) => (isValidNumberValue(raw, options) ? raw : undefined)
    }
  },

  boolean(options?: BooleanSchemaOptions): ExtSchema<boolean> {
    return {
      kind: 'boolean',
      defaultValue: options?.default,
      meta: options,
      parse(raw) {
        return typeof raw === 'boolean' ? raw : undefined
      }
    }
  },

  enum<const Values extends readonly [string, ...string[]]>(
    values: Values,
    options?: EnumSchemaOptions<Values[number]>
  ): ExtSchema<Values[number]> {
    const allowed = new Set<string>(values)
    return {
      kind: 'enum',
      defaultValue: options?.default,
      meta: { ...options, options: values },
      parse(raw) {
        return typeof raw === 'string' && allowed.has(raw) ? raw : undefined
      }
    }
  },

  literal<const V extends string | number | boolean>(value: V): ExtSchema<V> {
    return {
      kind: 'literal',
      defaultValue: value,
      parse(raw) {
        return raw === value ? value : undefined
      }
    }
  },

  array<Item extends JsonValue>(
    itemSchema: ExtSchema<Item>,
    options?: { readonly default?: readonly Item[] }
  ): ExtSchema<readonly Item[]> {
    return {
      kind: 'array',
      defaultValue: options?.default,
      parse(raw) {
        if (!Array.isArray(raw)) return undefined
        const out: Item[] = []
        for (const entry of raw) {
          const parsed = itemSchema.parse(entry)
          if (parsed === undefined) return undefined
          out.push(parsed)
        }
        return out
      }
    }
  },

  object<Shape extends Record<string, ExtSchema>>(
    shape: Shape
  ): ExtSchema<ShapeOutput<Shape>> {
    const entries = Object.entries(shape)
    return {
      kind: 'object',
      parse(raw) {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
          return undefined
        }
        const record = raw as Record<string, unknown>
        const out: Record<string, JsonValue> = {}
        for (const [key, fieldSchema] of entries) {
          const parsed = fieldSchema.parse(record[key])
          if (parsed === undefined) {
            if (fieldSchema.kind === 'optional') continue
            return undefined
          }
          out[key] = parsed
        }
        return out as ShapeOutput<Shape>
      }
    }
  },

  nullable<T extends JsonValue>(inner: ExtSchema<T>): ExtSchema<T | null> {
    return {
      kind: 'nullable',
      defaultValue: null,
      parse(raw) {
        if (raw === null) return null
        return inner.parse(raw)
      }
    }
  },

  custom<T extends JsonValue>(
    parse: (raw: unknown) => T | undefined
  ): ExtSchema<T> {
    return {
      kind: 'custom',
      parse(raw) {
        const parsed = parse(raw)
        if (parsed === undefined) return undefined
        return isSavableJsonValue(parsed) ? parsed : undefined
      }
    }
  }
} as const
