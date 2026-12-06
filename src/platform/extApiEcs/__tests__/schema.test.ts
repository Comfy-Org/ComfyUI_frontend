import { describe, expect, it } from 'vitest'

import { isJsonValue, t } from '@/platform/extApiEcs/schema'
import type { Infer } from '@/platform/extApiEcs/schema'

describe('isJsonValue', () => {
  it('accepts valid JSON primitives, arrays, plain objects, and non-cyclic DAGs', () => {
    const sharedLeaf = { tag: 'shared', count: 2 }
    const nullProtoObj = Object.create(null) as Record<string, unknown>
    nullProtoObj.flag = true

    expect(isJsonValue(null)).toBe(true)
    expect(isJsonValue('')).toBe(true)
    expect(isJsonValue('hello')).toBe(true)
    expect(isJsonValue(true)).toBe(true)
    expect(isJsonValue(false)).toBe(true)
    expect(isJsonValue(0)).toBe(true)
    expect(isJsonValue(-0)).toBe(true)
    expect(isJsonValue(42.5)).toBe(true)
    expect(isJsonValue(-100)).toBe(true)
    expect(isJsonValue([])).toBe(true)
    expect(isJsonValue([1, 'two', true, null, { nested: [3] }])).toBe(true)
    expect(isJsonValue({})).toBe(true)
    expect(isJsonValue(nullProtoObj)).toBe(true)
    expect(isJsonValue({ a: sharedLeaf, b: sharedLeaf })).toBe(true)
    expect(isJsonValue([sharedLeaf, sharedLeaf])).toBe(true)
  })

  it('rejects non-finite numbers, non-JSON primitives, class instances, and cycles', () => {
    class Box {
      value = 1
    }

    const cyclicObj: Record<string, unknown> = { ok: true }
    cyclicObj.self = cyclicObj

    const cyclicArr: unknown[] = [1]
    cyclicArr.push(cyclicArr)

    const nestedCycleA: Record<string, unknown> = {}
    const nestedCycleB: Record<string, unknown> = { a: nestedCycleA }
    nestedCycleA.b = nestedCycleB

    expect(isJsonValue(undefined)).toBe(false)
    expect(isJsonValue(Number.NaN)).toBe(false)
    expect(isJsonValue(Number.POSITIVE_INFINITY)).toBe(false)
    expect(isJsonValue(Number.NEGATIVE_INFINITY)).toBe(false)
    expect(isJsonValue(10n)).toBe(false)
    expect(isJsonValue(Symbol('s'))).toBe(false)
    expect(isJsonValue(() => 1)).toBe(false)
    expect(isJsonValue(new Date())).toBe(false)
    expect(isJsonValue(new Map())).toBe(false)
    expect(isJsonValue(new Set())).toBe(false)
    expect(isJsonValue(new Box())).toBe(false)
    expect(isJsonValue([1, undefined])).toBe(false)
    expect(isJsonValue([1, Number.NaN])).toBe(false)
    expect(isJsonValue({ bad: undefined })).toBe(false)
    expect(isJsonValue({ fn: () => {} })).toBe(false)
    expect(isJsonValue(cyclicObj)).toBe(false)
    expect(isJsonValue(cyclicArr)).toBe(false)
    expect(isJsonValue(nestedCycleA)).toBe(false)
  })
})

describe('t.* validators', () => {
  it('validates t.string and preserves metadata', () => {
    const schema = t.string({
      name: 'Title',
      description: 'Node title',
      default: 'Untitled'
    })

    expect(schema.kind).toBe('string')
    expect(Object.isFrozen(schema)).toBe(true)
    expect(schema.meta).toEqual({
      name: 'Title',
      description: 'Node title',
      default: 'Untitled'
    })

    expect(schema.parse('hello')).toEqual({ ok: true, value: 'hello' })
    expect(schema.parse('')).toEqual({ ok: true, value: '' })
    expect(schema.is('ok')).toBe(true)

    expect(schema.parse(123)).toEqual({ ok: false, error: 'Expected string' })
    expect(schema.parse(null)).toEqual({ ok: false, error: 'Expected string' })
    expect(schema.parse(undefined)).toEqual({
      ok: false,
      error: 'Expected string'
    })
    expect(schema.is(false)).toBe(false)
  })

  it('validates t.number including finiteness, min, and max bounds', () => {
    const unbounded = t.number()
    expect(unbounded.kind).toBe('number')
    expect(unbounded.parse(0)).toEqual({ ok: true, value: 0 })
    expect(unbounded.parse(-3.5)).toEqual({ ok: true, value: -3.5 })
    expect(unbounded.parse(Number.NaN)).toEqual({
      ok: false,
      error: 'Expected finite number'
    })
    expect(unbounded.parse(Number.POSITIVE_INFINITY)).toEqual({
      ok: false,
      error: 'Expected finite number'
    })
    expect(unbounded.parse('42')).toEqual({
      ok: false,
      error: 'Expected finite number'
    })

    const bounded = t.number({ min: 1, max: 120, step: 1 })
    expect(bounded.parse(1)).toEqual({ ok: true, value: 1 })
    expect(bounded.parse(60)).toEqual({ ok: true, value: 60 })
    expect(bounded.parse(120)).toEqual({ ok: true, value: 120 })
    expect(bounded.parse(0)).toEqual({
      ok: false,
      error: 'Expected number >= 1'
    })
    expect(bounded.parse(121)).toEqual({
      ok: false,
      error: 'Expected number <= 120'
    })
    expect(bounded.is(24)).toBe(true)
    expect(bounded.is(-5)).toBe(false)

    const minOnly = t.number({ min: 0 })
    expect(minOnly.parse(0)).toEqual({ ok: true, value: 0 })
    expect(minOnly.parse(1_000_000)).toEqual({ ok: true, value: 1_000_000 })
    expect(minOnly.parse(-0.01)).toEqual({
      ok: false,
      error: 'Expected number >= 0'
    })

    const maxOnly = t.number({ max: 10 })
    expect(maxOnly.parse(-500)).toEqual({ ok: true, value: -500 })
    expect(maxOnly.parse(10)).toEqual({ ok: true, value: 10 })
    expect(maxOnly.parse(10.1)).toEqual({
      ok: false,
      error: 'Expected number <= 10'
    })
  })

  it('validates t.boolean', () => {
    const schema = t.boolean({ default: false })
    expect(schema.kind).toBe('boolean')
    expect(schema.parse(true)).toEqual({ ok: true, value: true })
    expect(schema.parse(false)).toEqual({ ok: true, value: false })
    expect(schema.is(true)).toBe(true)

    expect(schema.parse(1)).toEqual({ ok: false, error: 'Expected boolean' })
    expect(schema.parse(0)).toEqual({ ok: false, error: 'Expected boolean' })
    expect(schema.parse('true')).toEqual({
      ok: false,
      error: 'Expected boolean'
    })
    expect(schema.is(null)).toBe(false)
  })

  it('validates t.enum and populates options metadata', () => {
    const format = t.enum(['mp4', 'webm', 'gif'], { default: 'mp4' })
    expect(format.kind).toBe('enum')
    expect(format.meta?.options).toEqual(['mp4', 'webm', 'gif'])
    expect(format.meta?.default).toBe('mp4')

    expect(format.parse('mp4')).toEqual({ ok: true, value: 'mp4' })
    expect(format.parse('gif')).toEqual({ ok: true, value: 'gif' })
    expect(format.is('webm')).toBe(true)

    expect(format.parse('avi')).toEqual({
      ok: false,
      error: 'Expected one of: mp4, webm, gif'
    })
    expect(format.parse(42)).toEqual({
      ok: false,
      error: 'Expected one of: mp4, webm, gif'
    })
    expect(format.is('mkv')).toBe(false)

    const withCustomOptions = t.enum(['a', 'b'], { options: ['A', 'B'] })
    expect(withCustomOptions.meta?.options).toEqual(['A', 'B'])
  })

  it('validates t.literal for string, number, boolean, and null', () => {
    const strLit = t.literal('v1')
    const numLit = t.literal(2)
    const boolLit = t.literal(true)
    const nullLit = t.literal(null)

    expect(strLit.kind).toBe('literal')
    expect(strLit.parse('v1')).toEqual({ ok: true, value: 'v1' })
    expect(strLit.parse('v2')).toEqual({
      ok: false,
      error: 'Expected literal v1'
    })

    expect(numLit.parse(2)).toEqual({ ok: true, value: 2 })
    expect(numLit.parse('2')).toEqual({
      ok: false,
      error: 'Expected literal 2'
    })

    expect(boolLit.parse(true)).toEqual({ ok: true, value: true })
    expect(boolLit.parse(false)).toEqual({
      ok: false,
      error: 'Expected literal true'
    })

    expect(nullLit.parse(null)).toEqual({ ok: true, value: null })
    expect(nullLit.parse(undefined)).toEqual({
      ok: false,
      error: 'Expected literal null'
    })
  })

  it('validates t.array and reports element index paths', () => {
    const numbers = t.array(t.number({ min: 0 }))
    expect(numbers.kind).toBe('array')
    expect(numbers.parse([])).toEqual({ ok: true, value: [] })
    expect(numbers.parse([0, 5, 10])).toEqual({ ok: true, value: [0, 5, 10] })

    expect(numbers.parse('not-an-array')).toEqual({
      ok: false,
      error: 'Expected array'
    })
    expect(numbers.parse([1, -2, 3])).toEqual({
      ok: false,
      error: 'Expected number >= 0',
      path: [1]
    })
  })

  it('validates t.object with required and optional properties and strips unknown keys', () => {
    const schema = t.object({
      name: t.string(),
      fps: t.number({ min: 1 }),
      note: t.optional(t.string())
    })
    type Output = Infer<typeof schema>

    expect(schema.kind).toBe('object')

    const parsed = schema.parse({ name: 'clip', fps: 24, extra: 'ignored' })
    expect(parsed).toEqual({ ok: true, value: { name: 'clip', fps: 24 } })

    const withOptional = schema.parse({
      name: 'clip',
      fps: 30,
      note: 'final'
    })
    const typedCheck: Output = { name: 'clip', fps: 30, note: 'final' }
    expect(withOptional).toEqual({ ok: true, value: typedCheck })

    const nullProto = Object.create(null) as Record<string, unknown>
    nullProto.name = 'bare'
    nullProto.fps = 12
    expect(schema.parse(nullProto)).toEqual({
      ok: true,
      value: { name: 'bare', fps: 12 }
    })

    expect(schema.parse(null)).toEqual({
      ok: false,
      error: 'Expected plain object'
    })
    expect(schema.parse([])).toEqual({
      ok: false,
      error: 'Expected plain object'
    })
    expect(schema.parse(new Date())).toEqual({
      ok: false,
      error: 'Expected plain object'
    })
    expect(schema.parse({ name: 'clip' })).toEqual({
      ok: false,
      error: 'Missing required property "fps"',
      path: ['fps']
    })
    expect(schema.parse({ name: 'clip', fps: 24, note: 99 })).toEqual({
      ok: false,
      error: 'Expected string',
      path: ['note']
    })
  })

  it('validates t.record and reports failing key paths', () => {
    const counts = t.record(t.number({ min: 0 }))
    expect(counts.kind).toBe('record')
    expect(counts.parse({})).toEqual({ ok: true, value: {} })
    expect(counts.parse({ a: 1, b: 2 })).toEqual({
      ok: true,
      value: { a: 1, b: 2 }
    })

    expect(counts.parse([])).toEqual({
      ok: false,
      error: 'Expected plain record object'
    })
    expect(counts.parse(null)).toEqual({
      ok: false,
      error: 'Expected plain record object'
    })
    expect(counts.parse(new Map())).toEqual({
      ok: false,
      error: 'Expected plain record object'
    })
    expect(counts.parse({ ok: 1, bad: -3 })).toEqual({
      ok: false,
      error: 'Expected number >= 0',
      path: ['bad']
    })
  })

  it('validates t.optional and preserves inner metadata', () => {
    const schema = t.optional(t.number({ min: 5, name: 'Count' }))
    expect(schema.kind).toBe('optional')
    expect(schema.meta?.name).toBe('Count')

    expect(schema.parse(undefined)).toEqual({ ok: true, value: undefined })
    expect(schema.parse(10)).toEqual({ ok: true, value: 10 })
    expect(schema.parse(2)).toEqual({
      ok: false,
      error: 'Expected number >= 5'
    })
    expect(schema.parse(null)).toEqual({
      ok: false,
      error: 'Expected finite number'
    })
  })

  it('validates t.nullable and preserves inner metadata', () => {
    const schema = t.nullable(t.string({ name: 'Color' }))
    expect(schema.kind).toBe('nullable')
    expect(schema.meta?.name).toBe('Color')

    expect(schema.parse(null)).toEqual({ ok: true, value: null })
    expect(schema.parse('#ff0000')).toEqual({ ok: true, value: '#ff0000' })
    expect(schema.parse(undefined)).toEqual({
      ok: false,
      error: 'Expected string'
    })
    expect(schema.parse(123)).toEqual({
      ok: false,
      error: 'Expected string'
    })
  })

  it('validates t.custom with type guards, boolean predicates, and custom names', () => {
    const isHexColor = (raw: unknown): raw is `#${string}` =>
      typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw)

    const namedCustom = t.custom(isHexColor, { name: 'HexColor' })
    expect(namedCustom.kind).toBe('custom')
    expect(namedCustom.parse('#1a2b3c')).toEqual({
      ok: true,
      value: '#1a2b3c'
    })
    expect(namedCustom.is('#1a2b3c')).toBe(true)
    expect(namedCustom.parse('red')).toEqual({
      ok: false,
      error: 'Value failed validation for "HexColor"'
    })

    const unnamedCustom = t.custom<number>(
      (raw) => typeof raw === 'number' && raw % 2 === 0
    )
    expect(unnamedCustom.parse(4)).toEqual({ ok: true, value: 4 })
    expect(unnamedCustom.parse(3)).toEqual({
      ok: false,
      error: 'Value failed custom validation'
    })
  })

  it('validates t.json using strict savable JSON semantics', () => {
    const schema = t.json({ description: 'Arbitrary JSON payload' })
    expect(schema.kind).toBe('json')

    const payload = { a: 1, b: ['two', null, true], c: { nested: 0 } }
    expect(schema.parse(payload)).toEqual({ ok: true, value: payload })
    expect(schema.is(payload)).toBe(true)

    expect(schema.parse(undefined)).toEqual({
      ok: false,
      error: 'Expected savable JSON value'
    })
    expect(schema.parse({ bad: Number.NaN })).toEqual({
      ok: false,
      error: 'Expected savable JSON value'
    })
    expect(schema.is(new Date())).toBe(false)
  })
})

describe('Standard Schema v1 compatibility and nested issue paths', () => {
  const workflowConfig = t.object({
    title: t.string(),
    exports: t.array(
      t.object({
        format: t.enum(['mp4', 'webm']),
        overrides: t.record(
          t.object({
            fps: t.number({ min: 1, max: 120 })
          })
        )
      })
    )
  })

  it('exposes Standard Schema v1 metadata and returns value on valid input', () => {
    expect(workflowConfig['~standard'].version).toBe(1)
    expect(workflowConfig['~standard'].vendor).toBe('@comfyorg/ext-ecs')

    const input = {
      title: 'Render',
      exports: [
        {
          format: 'mp4' as const,
          overrides: {
            preview: { fps: 24 }
          }
        }
      ]
    }

    const result = workflowConfig['~standard'].validate(input)
    expect(result).toEqual({ value: input })
    expect(result.issues).toBeUndefined()
  })

  it('returns Standard Schema v1 issues with undefined path for root failures', () => {
    const result = workflowConfig['~standard'].validate('not-an-object')
    expect(result).toEqual({
      issues: [
        {
          message: 'Expected plain object',
          path: undefined
        }
      ]
    })
  })

  it('propagates full nested error paths across object, array, and record boundaries', () => {
    const invalid = {
      title: 'Render',
      exports: [
        {
          format: 'mp4',
          overrides: {
            draft: { fps: 30 }
          }
        },
        {
          format: 'webm',
          overrides: {
            final: { fps: 240 }
          }
        }
      ]
    }

    expect(workflowConfig.parse(invalid)).toEqual({
      ok: false,
      error: 'Expected number <= 120',
      path: ['exports', 1, 'overrides', 'final', 'fps']
    })

    expect(workflowConfig['~standard'].validate(invalid)).toEqual({
      issues: [
        {
          message: 'Expected number <= 120',
          path: ['exports', 1, 'overrides', 'final', 'fps']
        }
      ]
    })
  })
})
