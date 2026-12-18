import { describe, expect, it } from 'vitest'

import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'
import { createPackIdentities } from '@/platform/nodeApi/packIdentity'
import { createNodeApiRuntime } from '@/platform/nodeApi/runtime'

import { createApi } from './api'

function comfy() {
  const { identify } = createPackIdentities(
    () => 'https://comfy.test/extensions/'
  )
  return createApi(
    createNodeApiRuntime(identify, createTestExtApiHost().runtime)
  )
}

describe('comfy of /comfy/api/v4.js', () => {
  it('is frozen', () => {
    expect(Object.isFrozen(comfy())).toBe(true)
  })

  it('freezes the groups it carries', () => {
    const api = comfy()

    for (const group of [
      api.documents,
      api.nodes,
      api.widgets,
      api.slots,
      api.links,
      api.groups
    ]) {
      expect(Object.isFrozen(group)).toBe(true)
    }
  })

  it('is not stable yet', () => {
    expect(comfy().STABLE).toBe(false)
  })

  it('gives 4.0.0 as a frozen version', () => {
    const version = comfy().getApiVersion()

    expect(version).toEqual([4, 0, 0])
    expect(Object.isFrozen(version)).toBe(true)
  })

  it.for([
    { text: 'v4.0.0', atLeast: true },
    { text: '3.9.9', atLeast: true },
    { text: 'v4.0.1', atLeast: false },
    { text: 'v5.0.0', atLeast: false }
  ])('compares $text with 4.0.0 as $atLeast', ({ text, atLeast }) => {
    expect(comfy().isApiVersionAtLeast(text)).toBe(atLeast)
  })

  it('ships no additive feature at 4.0.0', () => {
    expect(comfy().hasFeature('batch_edits')).toBe(false)
  })

  it.for([
    'registerPack',
    'getApiVersion',
    'isApiVersionAtLeast',
    'hasFeature'
  ] as const)('throws nothing from %s on a bad argument', (member) => {
    const api = comfy()

    for (const argument of [undefined, 'text', 1, {}]) {
      expect(() => Reflect.apply(api[member], api, [argument])).not.toThrow()
    }
  })
})
