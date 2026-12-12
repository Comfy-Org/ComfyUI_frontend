type JsonPrimitive = string | number | boolean | null

type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export type SchemaKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'literal'
  | 'array'
  | 'object'
  | 'record'
  | 'optional'
  | 'nullable'
  | 'custom'
  | 'json'

export interface SchemaMeta<T = unknown> {
  readonly name?: string
  readonly description?: string
  readonly category?: readonly string[]
  readonly default?: T
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly options?: readonly string[]
}

export type SchemaParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly error: string
      readonly path?: readonly (string | number)[]
    }

export interface StandardSchemaIssue {
  readonly message: string
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[]
}

export type StandardSchemaResult<T> =
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[] }

export interface StandardSchemaV1Props<T> {
  readonly version: 1
  readonly vendor: '@comfyorg/ext-ecs'
  readonly validate: (value: unknown) => StandardSchemaResult<T>
  readonly types?: {
    readonly input: T
    readonly output: T
  }
}

export interface Schema<T = unknown, K extends SchemaKind = SchemaKind> {
  readonly kind: K
  readonly meta?: SchemaMeta<T>
  parse(raw: unknown): SchemaParseResult<T>
  is(raw: unknown): raw is T
  readonly '~standard': StandardSchemaV1Props<T>
  readonly _type?: T
}

export type Infer<S> = S extends Schema<infer T> ? T : never

type OptionalKeys<Shape extends Record<string, Schema>> = {
  [K in keyof Shape]: Shape[K] extends Schema<unknown, 'optional'> ? K : never
}[keyof Shape]

type RequiredKeys<Shape extends Record<string, Schema>> = Exclude<
  keyof Shape,
  OptionalKeys<Shape>
>

type Flatten<T> = { [K in keyof T]: T[K] } & {}

export type ObjectShapeOutput<Shape extends Record<string, Schema>> = Flatten<
  { readonly [K in RequiredKeys<Shape>]: Infer<Shape[K]> } & {
    readonly [K in OptionalKeys<Shape>]?: Exclude<Infer<Shape[K]>, undefined>
  }
>

export type RequiredShapeOutput<
  Shape extends Record<string, Schema<JsonValue>>
> = {
  readonly [K in keyof Shape]: Infer<Shape[K]>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isJsonCollection(value: object, seen: WeakSet<object>): boolean {
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    const valid = value.every((item) => isJsonValue(item, seen))
    seen.delete(value)
    return valid
  }
  if (!isPlainObject(value)) {
    seen.delete(value)
    return false
  }
  for (const val of Object.values(value)) {
    if (!isJsonValue(val, seen)) {
      seen.delete(value)
      return false
    }
  }
  seen.delete(value)
  return true
}

/** Strict savable-JSON check: rejects NaN, Infinity, cycles, functions, symbols, undefined, and class instances. */
export function isJsonValue(
  value: unknown,
  seen = new WeakSet<object>()
): value is JsonValue {
  if (value === null) return true
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  return isJsonCollection(value, seen)
}

function makeSchema<T, K extends SchemaKind>(
  kind: K,
  parseFn: (raw: unknown) => SchemaParseResult<T>,
  meta?: SchemaMeta<T>
): Schema<T, K> {
  const schema: Schema<T, K> = {
    kind,
    meta,
    parse: parseFn,
    is(raw: unknown): raw is T {
      return parseFn(raw).ok
    },
    '~standard': {
      version: 1,
      vendor: '@comfyorg/ext-ecs',
      validate(value: unknown): StandardSchemaResult<T> {
        const result = parseFn(value)
        if (result.ok) {
          return { value: result.value }
        }
        return {
          issues: [
            {
              message: result.error,
              path: result.path
            }
          ]
        }
      }
    }
  }
  return Object.freeze(schema)
}

function ok<T>(value: T): SchemaParseResult<T> {
  return { ok: true, value }
}

function fail<T>(
  error: string,
  path?: readonly (string | number)[]
): SchemaParseResult<T> {
  return path && path.length > 0
    ? { ok: false, error, path }
    : { ok: false, error }
}

function customSchema<T>(
  guard: (raw: unknown) => raw is T,
  meta?: SchemaMeta<T>
): Schema<T, 'custom'>
function customSchema<T>(
  guard: (raw: unknown) => boolean,
  meta?: SchemaMeta<T>
): Schema<T, 'custom'>
function customSchema<T>(
  guard: (raw: unknown) => boolean,
  meta?: SchemaMeta<T>
): Schema<T, 'custom'> {
  return makeSchema(
    'custom',
    (raw) => {
      if (guard(raw)) return ok(raw as T)
      return fail(
        meta?.name
          ? `Value failed validation for "${meta.name}"`
          : 'Value failed custom validation'
      )
    },
    meta
  )
}

/** Zero-dependency, Standard-Schema-compatible runtime validator builder (`t.*`). */
export const t = {
  string(meta?: SchemaMeta<string>): Schema<string, 'string'> {
    return makeSchema(
      'string',
      (raw) => (typeof raw === 'string' ? ok(raw) : fail('Expected string')),
      meta
    )
  },

  number(meta?: SchemaMeta<number>): Schema<number, 'number'> {
    return makeSchema(
      'number',
      (raw) => {
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
          return fail('Expected finite number')
        }
        if (meta?.min !== undefined && raw < meta.min) {
          return fail(`Expected number >= ${meta.min}`)
        }
        if (meta?.max !== undefined && raw > meta.max) {
          return fail(`Expected number <= ${meta.max}`)
        }
        return ok(raw)
      },
      meta
    )
  },

  boolean(meta?: SchemaMeta<boolean>): Schema<boolean, 'boolean'> {
    return makeSchema(
      'boolean',
      (raw) => (typeof raw === 'boolean' ? ok(raw) : fail('Expected boolean')),
      meta
    )
  },

  enum<const Values extends readonly [string, ...string[]]>(
    values: Values,
    meta?: SchemaMeta<Values[number]>
  ): Schema<Values[number], 'enum'> {
    const allowed = new Set<string>(values)
    const mergedMeta: SchemaMeta<Values[number]> = {
      ...meta,
      options: meta?.options ?? values
    }
    return makeSchema(
      'enum',
      (raw) => {
        if (typeof raw === 'string' && allowed.has(raw)) {
          return ok(raw as Values[number])
        }
        return fail(`Expected one of: ${values.join(', ')}`)
      },
      mergedMeta
    )
  },

  literal<const V extends string | number | boolean | null>(
    value: V,
    meta?: SchemaMeta<V>
  ): Schema<V, 'literal'> {
    return makeSchema(
      'literal',
      (raw) =>
        raw === value ? ok(value) : fail(`Expected literal ${String(value)}`),
      meta
    )
  },

  array<Item>(
    item: Schema<Item>,
    meta?: SchemaMeta<readonly Item[]>
  ): Schema<readonly Item[], 'array'> {
    return makeSchema(
      'array',
      (raw) => {
        if (!Array.isArray(raw)) return fail('Expected array')
        const out: Item[] = []
        for (let i = 0; i < raw.length; i++) {
          const parsed = item.parse(raw[i])
          if (!parsed.ok) {
            return fail(parsed.error, [i, ...(parsed.path ?? [])])
          }
          out.push(parsed.value)
        }
        return ok(out)
      },
      meta
    )
  },

  object<Shape extends Record<string, Schema>>(
    shape: Shape,
    meta?: SchemaMeta<ObjectShapeOutput<Shape>>
  ): Schema<ObjectShapeOutput<Shape>, 'object'> {
    const entries = Object.entries(shape)
    return makeSchema(
      'object',
      (raw) => {
        if (!isPlainObject(raw)) return fail('Expected plain object')
        const out: Record<string, unknown> = {}
        for (const [key, fieldSchema] of entries) {
          const val = raw[key]
          if (val === undefined) {
            if (fieldSchema.kind === 'optional') continue
            return fail(`Missing required property "${key}"`, [key])
          }
          const parsed = fieldSchema.parse(val)
          if (!parsed.ok) {
            return fail(parsed.error, [key, ...(parsed.path ?? [])])
          }
          out[key] = parsed.value
        }
        return ok(out as ObjectShapeOutput<Shape>)
      },
      meta
    )
  },

  record<V>(
    value: Schema<V>,
    meta?: SchemaMeta<Readonly<Record<string, V>>>
  ): Schema<Readonly<Record<string, V>>, 'record'> {
    return makeSchema(
      'record',
      (raw) => {
        if (!isPlainObject(raw)) return fail('Expected plain record object')
        const out: Record<string, V> = {}
        for (const [key, entry] of Object.entries(raw)) {
          const parsed = value.parse(entry)
          if (!parsed.ok) {
            return fail(parsed.error, [key, ...(parsed.path ?? [])])
          }
          out[key] = parsed.value
        }
        return ok(out)
      },
      meta
    )
  },

  optional<T>(inner: Schema<T>): Schema<T | undefined, 'optional'> {
    return makeSchema(
      'optional',
      (raw) => {
        if (raw === undefined) return ok(undefined)
        return inner.parse(raw)
      },
      inner.meta as SchemaMeta<T | undefined> | undefined
    )
  },

  nullable<T>(inner: Schema<T>): Schema<T | null, 'nullable'> {
    return makeSchema(
      'nullable',
      (raw) => {
        if (raw === null) return ok(null)
        return inner.parse(raw)
      },
      inner.meta as SchemaMeta<T | null> | undefined
    )
  },

  custom: customSchema,

  json(meta?: SchemaMeta<JsonValue>): Schema<JsonValue, 'json'> {
    return makeSchema(
      'json',
      (raw) =>
        isJsonValue(raw) ? ok(raw) : fail('Expected savable JSON value'),
      meta
    )
  }
} as const
