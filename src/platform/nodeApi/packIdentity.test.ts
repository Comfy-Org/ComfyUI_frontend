import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'
import type { ComfyExtensionContext } from '@/platform/extApi/types'
import { createNodeApiRuntime } from '@/platform/nodeApi/runtime'
import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'
import { createApi } from '@/platform/nodeApi/v4/api'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'

const BASE = 'https://comfy.test/under/a/prefix/extensions/'

const ANCHORS: ServedPack = {
  segment: 'ComfyUI_Anchors',
  id: 'comfyui-anchors',
  version: '1.2.0'
}

function setup(
  served: readonly ServedPack[] | undefined,
  services: { readonly extensionsUrl?: () => string } = {
    extensionsUrl: () => BASE
  }
) {
  const { host } = createComfyApi({ getGraph: () => null, ...services })
  host.providePacks(served)
  const { runtime } = createTestExtApiHost()
  const comfy = createApi(createNodeApiRuntime(host.identifyPack, runtime))
  function registered(url: string): ComfyExtensionContext {
    return comfy.registerPack({ url })
  }
  function expectRefused(ctx: ComfyExtensionContext): void {
    ctx.widgets.attachToNodeTypes(['KSampler'], {
      id: 'refused',
      render: () => {}
    })
    expect(ctx.signal.aborted).toBe(true)
    expect(ctx.signal.reason).toMatchObject({ reason: 'pack_refused' })
    expect(ctx.pack).toEqual({ id: '', version: undefined })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: expect.stringContaining('registerPack needs ')
      }),
      expect.objectContaining({
        errorType: 'failure_registering_node_api_pack'
      })
    )
    expect(runtime.registries.listAttachedWidgets('KSampler')).toEqual([])
  }
  return { comfy, registered, expectRefused, provide: host.providePacks }
}

describe('the pack registerPack names', () => {
  describe('with the records of a backend that verifies packs', () => {
    const served = [
      ANCHORS,
      { segment: 'with space', id: 'spaced', version: null }
    ]

    it('is the record of the folder the module is in, under the base path', () => {
      const { registered } = setup(served)

      const ctx = registered(`${BASE}ComfyUI_Anchors/js/main.js`)

      expect(ctx.pack).toEqual({ id: 'comfyui-anchors', version: '1.2.0' })
      expect(ctx.signal.aborted).toBe(false)
    })

    it('stays the same context when the backend gives the same record at a later startup', () => {
      const { registered, provide } = setup(served)
      const first = registered(`${BASE}ComfyUI_Anchors/a.js`)

      provide([{ ...ANCHORS }])

      expect(registered(`${BASE}ComfyUI_Anchors/b.js`)).toBe(first)
    })

    it('reads the module path without its query or fragment', () => {
      const { registered } = setup(served)

      expect(
        registered(`${BASE}ComfyUI_Anchors/main.js?v=3&retry=1#top`).pack.id
      ).toBe('comfyui-anchors')
    })

    it('decodes the folder segment', () => {
      const { registered } = setup(served)

      expect(registered(`${BASE}with%20space/main.js`).pack).toEqual({
        id: 'spaced',
        version: undefined
      })
    })

    it('accepts import.meta itself', () => {
      const { comfy } = setup(served)
      const meta = Object.assign(Object.create(null), {
        url: `${BASE}ComfyUI_Anchors/main.js`,
        resolve: () => ''
      })

      expect(comfy.registerPack(meta).pack.id).toBe('comfyui-anchors')
    })

    it.for([
      { name: 'a folder with no record', url: `${BASE}Unknown/main.js` },
      {
        name: 'a folder named in another case',
        url: `${BASE}comfyui_anchors/main.js`
      }
    ])('is refused for $name', ({ url }) => {
      const { registered, expectRefused } = setup(served)

      expectRefused(registered(url))
    })
  })

  it.for([
    {
      name: 'the root extensions folder of a prefixed install',
      url: 'https://comfy.test/extensions/ComfyUI_Anchors/main.js'
    },
    {
      name: 'another origin',
      url: 'https://elsewhere.test/under/a/prefix/extensions/ComfyUI_Anchors/main.js'
    },
    { name: 'a file directly in the extensions folder', url: `${BASE}main.js` },
    { name: 'an empty folder segment', url: `${BASE}/main.js` },
    {
      name: 'a segment that does not decode',
      url: `${BASE}bad%E0%A4%A/main.js`
    },
    { name: 'a relative URL', url: 'ComfyUI_Anchors/main.js' }
  ])('is refused for a module outside a pack folder: $name', ({ url }) => {
    const { registered, expectRefused } = setup([ANCHORS])

    expectRefused(registered(url))
  })

  it.for([
    { name: 'nothing', meta: undefined },
    { name: 'null', meta: null },
    { name: 'a URL as text', meta: `${BASE}ComfyUI_Anchors/main.js` },
    { name: 'an object without a url', meta: {} },
    { name: 'a url that is not text', meta: { url: 5 } },
    {
      name: 'an object whose url cannot be read',
      meta: new Proxy(
        {},
        {
          get() {
            throw new Error('no')
          }
        }
      )
    }
  ])('is refused for $name as the module’s meta', ({ meta }) => {
    const { comfy, expectRefused } = setup([ANCHORS])

    expectRefused(Reflect.apply(comfy.registerPack, comfy, [meta]))
  })

  describe('with no records, from a backend that does not verify packs', () => {
    it('is folder:<segment>, decoded as served, with no version', () => {
      const { registered } = setup(undefined)

      expect(registered(`${BASE}My%20Anchors/main.js?v=1`).pack).toEqual({
        id: 'folder:My Anchors',
        version: undefined
      })
    })

    it('is one context for the folder, and a folder named in another case its own', () => {
      const { registered } = setup(undefined)
      const anchors = registered(`${BASE}Anchors/a.js`)

      expect(registered(`${BASE}Anchors/deep/b.js`)).toBe(anchors)
      expect(registered(`${BASE}anchors/b.js`).pack.id).toBe('folder:anchors')
    })

    it('takes a folder named like a field a node saves, as its id cannot be one', () => {
      const { registered } = setup(undefined)

      expect(registered(`${BASE}title/main.js`).pack.id).toBe('folder:title')
    })

    it('is still refused for a module outside a pack folder', () => {
      const { registered, expectRefused } = setup(undefined)

      expectRefused(registered('https://comfy.test/extensions/Anchors/main.js'))
    })
  })

  it.for([
    {
      name: 'one id at two folders',
      records: [
        ANCHORS,
        { segment: 'Anchors_Copy', id: ANCHORS.id, version: '0.9.0' }
      ],
      unverified: ['ComfyUI_Anchors', 'Anchors_Copy'],
      warning: `${ANCHORS.id} under the folders ComfyUI_Anchors, Anchors_Copy`
    },
    {
      name: 'one folder with two records',
      records: [ANCHORS, { ...ANCHORS, id: 'other-anchors' }],
      unverified: ['ComfyUI_Anchors'],
      warning: `${ANCHORS.id}, other-anchors under the one folder ComfyUI_Anchors`
    }
  ])(
    'is folder:<segment> for each folder of a list with $name, reported once naming the id and folders, and the record for the rest',
    ({ records, unverified, warning }) => {
      const reported = vi.mocked(reportError)
      const list = [
        ...records,
        { segment: 'Steady', id: 'steady', version: null }
      ]
      const { registered, provide } = setup(list)
      provide(list)

      for (const segment of unverified) {
        expect(registered(`${BASE}${segment}/main.js`).pack.id).toBe(
          `folder:${segment}`
        )
      }
      expect(registered(`${BASE}Steady/main.js`).pack.id).toBe('steady')
      expect(reported).toHaveBeenCalledOnce()
      expect(String(reported.mock.calls[0][0])).toContain(warning)
    }
  )

  it.for([
    { name: 'a field a node saves', id: 'properties' },
    { name: 'the saved fields of packs', id: 'extensions' },
    { name: 'a folder entry', id: 'folder:anchors' },
    { name: 'a name the registry refuses', id: '-anchors' }
  ])('is refused for a verified id that is $name', ({ id }) => {
    const { registered, expectRefused } = setup([
      { segment: 'Clash', id, version: null }
    ])

    expectRefused(registered(`${BASE}Clash/main.js`))
  })

  it('takes the page’s /extensions/ as the base when the host gives none', () => {
    const { registered } = setup([ANCHORS], {})

    expect(
      registered(
        new URL('/extensions/ComfyUI_Anchors/main.js', window.location.href)
          .href
      ).pack.id
    ).toBe('comfyui-anchors')
  })
})
