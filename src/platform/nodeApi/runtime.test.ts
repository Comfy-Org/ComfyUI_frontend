import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it } from 'vitest'

import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'
import type { ComfyExtensionContext } from '@/platform/extApi/types'
import { createPackIdentities } from '@/platform/nodeApi/packIdentity'
import { createNodeApiRuntime } from '@/platform/nodeApi/runtime'
import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'
import { createApi } from '@/platform/nodeApi/v4/api'

const BASE = 'https://comfy.test/ComfyUI/extensions/'

const ANCHORS: ServedPack = {
  segment: 'ComfyUI_Anchors',
  id: 'comfyui-anchors',
  version: '1.2.0'
}

function setup(served?: readonly ServedPack[]) {
  const identities = createPackIdentities(() => BASE)
  identities.provide(served)
  const { runtime, storageFiles } = createTestExtApiHost()
  const comfy = createApi(createNodeApiRuntime(identities.identify, runtime))
  return { comfy, runtime, storageFiles }
}

function attach(ctx: ComfyExtensionContext, id: string): void {
  ctx.widgets.attachToNodeTypes(['KSampler'], { id, render: () => {} })
}

describe('registerPack', () => {
  it.for([
    { order: 'a first', modules: ['a.js', 'deep/b.mjs'] },
    { order: 'b first', modules: ['deep/b.mjs', 'a.js'] }
  ])(
    'gives two modules of one folder the same live context, $order',
    ({ modules }) => {
      const { comfy } = setup([ANCHORS])

      const [first, second] = modules.map((path) =>
        comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/${path}` })
      )

      expect(second).toBe(first)
      expect(first.signal.aborted).toBe(false)
    }
  )

  it('names the pack by the verified record of its folder, under a non-root base path', () => {
    const { comfy } = setup([ANCHORS])

    const ctx = comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/main.js` })

    expect(ctx.pack).toEqual({ id: 'comfyui-anchors', version: '1.2.0' })
  })

  it('names the pack folder:<segment> when the backend lists no packs', () => {
    const { comfy } = setup(undefined)

    const ctx = comfy.registerPack({ url: `${BASE}My%20Pack/main.js` })

    expect(ctx.pack).toEqual({ id: 'folder:My Pack', version: undefined })
    expect(ctx.signal.aborted).toBe(false)
  })

  it('names a folder the list gives two ids folder:<segment>, and reports it once', () => {
    const { comfy } = setup([ANCHORS, { ...ANCHORS, id: 'other-anchors' }])

    const ctx = comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/main.js` })
    comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/other.js` })

    expect(ctx.pack.id).toBe('folder:ComfyUI_Anchors')
    expect(reportError).toHaveBeenCalledOnce()
  })

  it.for([
    {
      case: 'outside the extensions folder',
      url: 'https://comfy.test/ComfyUI/scripts/main.js'
    },
    {
      case: 'in a folder the list does not name',
      url: `${BASE}Unlisted/main.js`
    },
    { case: 'in a folder whose id is reserved', url: `${BASE}Clash/main.js` }
  ])(
    'gives a module $case an aborted context, reported once, without throwing',
    async ({ url }) => {
      const { comfy, runtime, storageFiles } = setup([
        ANCHORS,
        { segment: 'Clash', id: 'properties', version: null }
      ])

      const ctx = comfy.registerPack({ url })
      attach(ctx, 'refused-widget')

      expect(await ctx.storage.set('notes.json', 'kept')).toBe(false)
      expect(await ctx.storage.list()).toBeUndefined()
      expect(storageFiles.size).toBe(0)
      expect(ctx.signal.aborted).toBe(true)
      expect(ctx.signal.reason).toMatchObject({ reason: 'pack_refused' })
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: expect.stringContaining('registerPack')
        }),
        expect.objectContaining({
          errorType: 'failure_registering_node_api_pack'
        })
      )
      expect(runtime.registries.listAttachedWidgets('KSampler')).toEqual([])
    }
  )

  it('gives every refused module of one folder the same aborted context, and reports the folder once', () => {
    const { comfy } = setup([ANCHORS])

    const first = comfy.registerPack({ url: `${BASE}Unlisted/main.js` })
    const second = comfy.registerPack({ url: `${BASE}Unlisted/lib/more.js` })

    expect(second).toBe(first)
    expect(reportError).toHaveBeenCalledOnce()
  })

  it("ends both modules' registrations when the pack is deactivated, and a re-import registers one set", () => {
    const { comfy, runtime } = setup([ANCHORS])
    function importBoth() {
      attach(comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/a.js` }), 'a')
      attach(comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/b.js` }), 'b')
    }
    function attachedIds() {
      return runtime.registries
        .listAttachedWidgets('KSampler')
        .map(({ definition }) => definition.id)
    }
    importBoth()
    const before = comfy.registerPack({ url: `${BASE}ComfyUI_Anchors/a.js` })

    runtime.deactivatePack(ANCHORS.id)

    expect(before.signal.aborted).toBe(true)
    expect(attachedIds()).toEqual([])

    importBoth()

    expect(attachedIds()).toEqual(['a', 'b'])
  })
})
