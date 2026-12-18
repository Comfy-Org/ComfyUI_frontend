import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { featureNames, surfaceChanges } from './surface'

const BASELINE = [
  'Comfy.getApiVersion: () => ApiVersion',
  'Comfy.registerPack: (meta: { readonly url: string; }) => ComfyExtensionContext',
  'ComfyExtensionContext.signal: AbortSignal'
]

describe('surfaceChanges', () => {
  it('passes an unchanged surface', () => {
    expect(surfaceChanges(BASELINE, BASELINE, new Set())).toEqual([])
  })

  it('fails a removed member', () => {
    expect(surfaceChanges(BASELINE, BASELINE.slice(1), new Set())).toEqual([
      'removed Comfy.getApiVersion'
    ])
  })

  it.for([
    {
      how: 'its type',
      line: 'Comfy.registerPack: (meta: unknown) => ComfyExtensionContext'
    },
    {
      how: 'whether it is optional',
      line: 'Comfy.registerPack?: (meta: { readonly url: string; }) => ComfyExtensionContext'
    }
  ])('fails a member that changed $how', ({ line }) => {
    const current = [BASELINE[0], line, BASELINE[2]]

    expect(surfaceChanges(BASELINE, current, new Set())).toEqual([
      'changed Comfy.registerPack'
    ])
  })

  it.for([
    {
      how: 'required and listed',
      line: 'Comfy.batch: () => void',
      listed: ['batch']
    },
    {
      how: 'optional and unlisted',
      line: 'Comfy.batch?: () => void',
      listed: []
    }
  ])('fails an added member that is $how', ({ line, listed }) => {
    expect(
      surfaceChanges(BASELINE, [...BASELINE, line], new Set(listed))
    ).toEqual(['added Comfy.batch without making it optional and listing it'])
  })

  it('fails a required member added to an interface the baseline names without members', () => {
    const baseline = [...BASELINE, 'Comfy.nodes: ComfyNodes']

    expect(
      surfaceChanges(
        baseline,
        [...baseline, 'ComfyNodes.get: () => void'],
        new Set()
      )
    ).toEqual([
      'added ComfyNodes.get without making it optional and listing it'
    ])
  })

  it('passes an added member that is optional and listed, with the members of a new interface it brings', () => {
    const current = [
      ...BASELINE,
      'Comfy.batch?: (run: () => void) => BatchResult | undefined',
      'BatchResult.ok: boolean'
    ]

    expect(surfaceChanges(BASELINE, current, new Set(['batch']))).toEqual([])
  })
})

describe('featureNames', () => {
  it('names the first element of each FEATURES entry', () => {
    const source = ts.createSourceFile(
      'features.ts',
      [
        'export const VERSION = Object.freeze([4, 1, 0])',
        'export const FEATURES = new Map([',
        "  ['batch', Object.freeze([4, 1, 0])],",
        "  ['preview', Object.freeze([4, 1, 0])],",
        "  ['pair', 'second']",
        '])',
        "const OTHER = new Map([['hidden', 1]])"
      ].join('\n'),
      ts.ScriptTarget.ESNext
    )

    expect([...featureNames(source)]).toEqual(['batch', 'preview', 'pair'])
  })

  it('names nothing when FEATURES has no entries', () => {
    const source = ts.createSourceFile(
      'features.ts',
      'export const FEATURES: ReadonlyMap<string, ApiVersion> = new Map()',
      ts.ScriptTarget.ESNext
    )

    expect(featureNames(source).size).toBe(0)
  })
})
