import { beforeEach, describe, expect, it } from 'vitest'

import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type { ComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import { expectRefusal } from '@/platform/nodeApi/v4/__tests__/refusal'
import {
  moduleUrl,
  registerTestPack
} from '@/platform/nodeApi/v4/__tests__/testPack'

describe('an unverified PackId', () => {
  it('is one define and extend accept', () => {
    const api = createComfyApi({ getGraph: () => null })
    api.host.providePacks(undefined)
    const packId = api.comfy.registerPack({ url: moduleUrl('Anchors') })

    expect(() =>
      api.comfy.defs.define(packId, { type: 'Anchors/Unverified' })
    ).not.toThrow()
    expect(() => api.comfy.defs.extend(packId, 'Any', () => {})).not.toThrow()
  })
})

describe('the PackId define and extend take', () => {
  let api: ComfyApi

  beforeEach(() => {
    api = createComfyApi({ getGraph: () => null })
  })

  it.for([
    { name: 'nothing', packId: undefined },
    { name: 'a type name in its place', packId: 'Pack/Type' },
    {
      name: 'a copy of a PackId',
      packId: { id: 'test-pack', version: '1.0.0' }
    }
  ])('refuses $name before anything is registered', ({ packId }) => {
    registerTestPack(api)

    expectRefusal(
      () =>
        Reflect.apply(api.comfy.defs.define, api.comfy.defs, [
          packId,
          { type: 'Pack/Refused' }
        ]),
      'define'
    )
    expectRefusal(
      () =>
        Reflect.apply(api.comfy.defs.extend, api.comfy.defs, [
          packId,
          'Pack/Refused',
          () => {}
        ]),
      'extend'
    )
    expect(api.comfy.defs.has('Pack/Refused')).toBe(false)
  })

  it('refuses a PackId another API issued', () => {
    const other = createComfyApi({ getGraph: () => null })
    const foreign = registerTestPack(other)

    expectRefusal(
      () => api.comfy.defs.define(foreign, { type: 'Pack/Foreign' }),
      'define'
    )
    expectRefusal(() => api.comfy.defs.extend(foreign, 'X', () => {}), 'extend')
  })
})
