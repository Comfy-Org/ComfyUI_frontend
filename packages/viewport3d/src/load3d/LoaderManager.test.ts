import * as THREE from 'three'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { isGaussianSplatPLY } from './loader/ply'

import type {
  EventManagerInterface,
  Load3dHost,
  MaterialMode,
  ModelManagerInterface,
} from './interfaces'
import { LoaderManager } from './LoaderManager'
import type {
  ModelAdapter,
  ModelAdapterCapabilities,
  ModelLoadContext,
} from './ModelAdapter'
import { fetchModelData } from './ModelAdapter'

function makeEventManagerStub() {
  return {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    emitEvent: vi.fn(),
  }
}

type ModelManagerStub = {
  clearModel: ReturnType<typeof vi.fn>
  setupModel: ReturnType<typeof vi.fn>
  setOriginalModel: ReturnType<typeof vi.fn>
  originalMaterials: WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>
  standardMaterial: THREE.MeshStandardMaterial
  materialMode: MaterialMode
  originalFileName: string | null
  originalURL: string | null
}

const STUB_CAPS = {} as ModelAdapterCapabilities
const loadResult = (object: THREE.Object3D) => ({
  object,
  capabilities: STUB_CAPS,
})

function makeModelManagerStub(): ModelManagerStub {
  return {
    clearModel: vi.fn(),
    setupModel: vi.fn().mockResolvedValue(undefined),
    setOriginalModel: vi.fn(),
    originalMaterials: new WeakMap(),
    standardMaterial: new THREE.MeshStandardMaterial(),
    materialMode: 'original',
    originalFileName: 'model',
    originalURL: null,
  }
}

const { meshLoad, meshDisposeModel, splatLoad, pointCloudLoad } = vi.hoisted(
  () => ({
    meshLoad: vi.fn(),
    meshDisposeModel: vi.fn(),
    splatLoad: vi.fn(),
    pointCloudLoad: vi.fn(),
  }),
)

vi.mock(import('./MeshModelAdapter'), () => ({
  MeshModelAdapter: fromAny(
    class {
      readonly kind = 'mesh' as const
      readonly extensions = ['stl', 'fbx', 'obj', 'gltf', 'glb'] as const
      readonly capabilities = {}
      load = meshLoad
      disposeModel = meshDisposeModel
    },
  ),
}))

vi.mock(import('./PointCloudModelAdapter'), () => ({
  PointCloudModelAdapter: fromAny(
    class {
      readonly kind = 'pointCloud' as const
      readonly extensions = ['ply'] as const
      readonly capabilities = {}
      load = pointCloudLoad
    },
  ),
}))

vi.mock(import('./SplatModelAdapter'), () => ({
  SplatModelAdapter: fromAny(
    class {
      readonly kind = 'splat' as const
      readonly extensions = ['spz', 'splat', 'ksplat', 'ply'] as const
      readonly capabilities = {}
      matches = async (
        ext: string,
        fetchBytes: () => Promise<ArrayBuffer>,
      ): Promise<boolean> => {
        if (ext !== 'ply') return true
        return isGaussianSplatPLY(await fetchBytes())
      }
      load = splatLoad
    },
  ),
}))

vi.mock(import('./ModelAdapter'), { spy: true })

vi.mock(import('./loader/ply'), () => ({
  isGaussianSplatPLY: vi.fn(),
}))

type LoaderManagerInternals = {
  pickAdapter(
    extension: string,
    fetchBytes: () => Promise<ArrayBuffer>,
  ): Promise<ModelAdapter | null>
}

const host: Load3dHost = {
  fetchApi: vi.fn(),
  getPLYEngine: () => 'threejs',
  resolveImageURL: (uploadPath) => uploadPath,
}

function makeLoaderManager(loaderHost: Load3dHost = host) {
  const modelManager = makeModelManagerStub()
  const eventManager = makeEventManagerStub()
  const lm = new LoaderManager(
    modelManager as unknown as ConstructorParameters<typeof LoaderManager>[0],
    eventManager,
    loaderHost,
  )
  const internals = lm as unknown as LoaderManagerInternals
  const pick = (ext: string) =>
    internals.pickAdapter.call(lm, ext, () =>
      vi.mocked(fetchModelData)(host.fetchApi, '', ''),
    )
  return { lm, modelManager, eventManager, pick }
}

describe('LoaderManager', () => {
  beforeEach(() => {
    meshLoad.mockResolvedValue(null)
    meshDisposeModel.mockReset()
    splatLoad.mockResolvedValue(null)
    pointCloudLoad.mockResolvedValue(null)
    vi.mocked(fetchModelData).mockResolvedValue(new ArrayBuffer(0))
    vi.mocked(isGaussianSplatPLY).mockResolvedValue(false)
  })

  describe('getCurrentAdapter', () => {
    it('returns null before any model loads', () => {
      const { lm } = makeLoaderManager()
      expect(lm.getCurrentAdapter()).toBeNull()
    })

    it('resets to null at the start of a new load', async () => {
      const { lm } = makeLoaderManager()
      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=cube.glb')
      expect(lm.getCurrentAdapter()?.kind).toBe('mesh')

      await lm.loadModel('api/view?filename=cube.xyz')
      expect(lm.getCurrentAdapter()).toBeNull()
    })

    it('stays null when the adapter rejects (does not publish stale adapter)', async () => {
      const { lm } = makeLoaderManager()

      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))
      await lm.loadModel('api/view?filename=cube.glb')
      expect(lm.getCurrentAdapter()?.kind).toBe('mesh')

      splatLoad.mockRejectedValueOnce(new Error('boom'))

      await lm.loadModel('api/view?filename=scan.splat')

      expect(lm.getCurrentAdapter()).toBeNull()
    })

    it('stays null when the adapter resolves null (parse failure)', async () => {
      const { lm } = makeLoaderManager()
      pointCloudLoad.mockResolvedValueOnce(null)

      await lm.loadModel('api/view?filename=scan.ply')

      expect(lm.getCurrentAdapter()).toBeNull()
    })
  })

  describe('loadModel ordering', () => {
    it('keeps the old adapter current while clearModel runs (so future dispose hooks see it)', async () => {
      const oldAdapter = {
        kind: 'splat' as const,
        extensions: ['splat'] as const,
        capabilities: {
          fitToViewer: false,
          requiresMaterialRebuild: false,
          gizmoTransform: false,
          lighting: false,
          exportable: false,
          materialModes: [],
          fitTargetSize: 5,
        },
        load: vi.fn().mockResolvedValue(null),
      } satisfies ModelAdapter

      const modelManager = {
        originalMaterials: new WeakMap(),
        clearModel: vi.fn(),
        setupModel: vi.fn(),
      } as unknown as ModelManagerInterface
      const eventManager: EventManagerInterface = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        emitEvent: vi.fn(),
      }

      let adapterDuringClear: ModelAdapter | null | undefined
      const adapterRef = {
        current: oldAdapter as ModelAdapter | null,
        capabilities:
          oldAdapter.capabilities as ModelAdapterCapabilities | null,
      }
      const lm = new LoaderManager(
        modelManager,
        eventManager,
        host,
        [oldAdapter],
        adapterRef,
      )
      ;(modelManager.clearModel as ReturnType<typeof vi.fn>).mockImplementation(
        () => {
          adapterDuringClear = lm.getCurrentAdapter()
        },
      )

      await lm.loadModel(
        'api/view?type=input&subfolder=&filename=a.splat',
        'a.splat',
      )

      expect(adapterDuringClear).toBe(oldAdapter)
    })

    it('does not let a slow stale load clobber adapterRef after a newer load took over', async () => {
      const { lm } = makeLoaderManager()

      let resolveSplatLoad!: (model: THREE.Object3D) => void
      const slowSplatLoad = new Promise<THREE.Object3D>((resolve) => {
        resolveSplatLoad = resolve
      })
      splatLoad.mockReturnValueOnce(slowSplatLoad.then(loadResult))
      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      const aPromise = lm.loadModel('api/view?filename=a.splat')

      await Promise.resolve()

      await lm.loadModel('api/view?filename=b.glb')
      expect(lm.getCurrentAdapter()?.kind).toBe('mesh')

      resolveSplatLoad(new THREE.Object3D())
      await aPromise

      expect(lm.getCurrentAdapter()?.kind).toBe('mesh')
    })
  })

  describe('pickAdapter', () => {
    it.for(['stl', 'fbx', 'obj', 'gltf', 'glb'])(
      'routes %s to the mesh adapter',
      async (ext) => {
        const { pick } = makeLoaderManager()
        expect((await pick(ext))?.kind).toBe('mesh')
      },
    )

    it.for(['spz', 'splat', 'ksplat'])(
      'routes %s to the splat adapter',
      async (ext) => {
        const { pick } = makeLoaderManager()
        expect((await pick(ext))?.kind).toBe('splat')
      },
    )

    it('routes .ply to the splat adapter when the bytes look like 3DGS', async () => {
      vi.mocked(isGaussianSplatPLY).mockResolvedValue(true)
      const { pick } = makeLoaderManager()
      expect((await pick('ply'))?.kind).toBe('splat')
    })

    it('falls back to the point-cloud adapter for .ply that is not 3DGS', async () => {
      vi.mocked(isGaussianSplatPLY).mockResolvedValue(false)
      const { pick } = makeLoaderManager()
      expect((await pick('ply'))?.kind).toBe('pointCloud')
    })

    it('returns null for unknown extensions', async () => {
      const { pick } = makeLoaderManager()
      expect(await pick('xyz')).toBeNull()
      expect(await pick('')).toBeNull()
    })
  })

  describe('loadModel', () => {
    it('emits modelLoadingStart and records originalURL before dispatching', async () => {
      const { lm, eventManager, modelManager } = makeLoaderManager()

      await lm.loadModel('api/view?filename=cube.glb')

      expect(eventManager.emitEvent).toHaveBeenCalledWith(
        'modelLoadingStart',
        null,
      )
      expect(modelManager.originalURL).toBe('api/view?filename=cube.glb')
    })

    it('clears any existing model before routing to the adapter', async () => {
      const { lm, modelManager } = makeLoaderManager()
      const order: string[] = []
      modelManager.clearModel.mockImplementation(() => order.push('clear'))
      meshLoad.mockImplementationOnce(async () => {
        order.push('load')
        return null
      })

      await lm.loadModel('api/view?filename=cube.glb')

      expect(order).toEqual(['clear', 'load'])
    })

    it('derives originalFileName from an explicit originalFileName argument', async () => {
      const { lm, modelManager } = makeLoaderManager()

      await lm.loadModel('api/view?filename=ignored.glb', 'uploads/my-cube.glb')

      expect(modelManager.originalFileName).toBe('my-cube')
    })

    it('derives originalFileName from the URL filename param when no override is given', async () => {
      const { lm, modelManager } = makeLoaderManager()

      await lm.loadModel('api/view?filename=cube.glb')

      expect(modelManager.originalFileName).toBe('cube')
    })

    it('falls back to "model" when the URL has no filename param', async () => {
      const { lm, modelManager } = makeLoaderManager()

      await lm.loadModel('api/view?other=1')

      expect(modelManager.originalFileName).toBe('model')
    })

    it('reports an unknown type when the file extension cannot be determined', async () => {
      const { lm, modelManager } = makeLoaderManager()

      await expect(lm.loadModel('api/view?other=1')).resolves.toBe(
        'unknown-type',
      )

      expect(modelManager.setupModel).not.toHaveBeenCalled()
      expect(meshLoad).not.toHaveBeenCalled()
    })

    describe('format from the asset display name', () => {
      function hostNaming(names: Record<string, string>) {
        const getDisplayFileName = vi.fn(
          (servedFileName: string): string | undefined => names[servedFileName],
        )
        return {
          getDisplayFileName,
          loaderHost: { ...host, getDisplayFileName } satisfies Load3dHost,
        }
      }

      it.for([
        { served: 'blake3:abc', display: '3d/tiger.glb', extension: 'glb' },
        { served: 'abc', display: 'tiger.OBJ', extension: 'obj' },
        { served: 'abc.bin', display: 'scan.splat', extension: 'splat' },
      ])(
        'loads $served as $extension and fetches it by the served name',
        async ({ served, display, extension }) => {
          const { loaderHost } = hostNaming({ [served]: display })
          const { lm } = makeLoaderManager(loaderHost)
          const adapterLoad = extension === 'splat' ? splatLoad : meshLoad
          adapterLoad.mockImplementationOnce(
            async (
              _ctx: ModelLoadContext,
              _path: string,
              _filename: string,
              fetchBytes: () => Promise<ArrayBuffer>,
            ) => {
              await fetchBytes()
              return loadResult(new THREE.Object3D())
            },
          )

          await expect(
            lm.loadModel(`api/view?filename=${encodeURIComponent(served)}`),
          ).resolves.toBe('loaded')

          expect(adapterLoad).toHaveBeenCalledWith(
            expect.anything(),
            'api/view?type=input&subfolder=&filename=',
            served,
            expect.any(Function),
            extension,
          )
          expect(fetchModelData).toHaveBeenCalledWith(
            loaderHost.fetchApi,
            'api/view?type=input&subfolder=&filename=',
            served,
            undefined,
          )
        },
      )

      it.for<{ name: string; names: Record<string, string> }>([
        { name: 'the host knows no other name', names: {} },
        { name: 'the host returns the same name', names: { abc: 'abc' } },
        { name: 'the display name has no extension', names: { abc: 'tiger' } },
      ])('reports an unknown type when $name', async ({ names }) => {
        const { loaderHost } = hostNaming(names)
        const { lm } = makeLoaderManager(loaderHost)

        await expect(lm.loadModel('api/view?filename=abc')).resolves.toBe(
          'unknown-type',
        )

        expect(meshLoad).not.toHaveBeenCalled()
      })

      it('reports an unknown type when the host cannot map names', async () => {
        const { lm } = makeLoaderManager()

        await expect(
          lm.loadModel('api/view?filename=blake3%3Aabc'),
        ).resolves.toBe('unknown-type')
      })

      it('rejects an unresolvable name when silent is set', async () => {
        const { loaderHost } = hostNaming({})
        const { lm } = makeLoaderManager(loaderHost)

        await expect(
          lm.loadModel('api/view?filename=abc', undefined, { silent: true }),
        ).rejects.toThrow(/Unknown model file type/)
      })

      it('leaves a supported extension untouched without asking the host', async () => {
        const { loaderHost, getDisplayFileName } = hostNaming({
          'cube.glb': 'scan.splat',
        })
        const { lm } = makeLoaderManager(loaderHost)

        await lm.loadModel('api/view?filename=cube.glb')

        expect(getDisplayFileName).not.toHaveBeenCalled()
        expect(meshLoad).toHaveBeenCalledWith(
          expect.anything(),
          expect.any(String),
          'cube.glb',
          expect.any(Function),
          'glb',
        )
      })

      it('takes the extension from originalFileName before the served name', async () => {
        const { loaderHost, getDisplayFileName } = hostNaming({
          'blake3:abc': 'scan.splat',
        })
        const { lm, modelManager } = makeLoaderManager(loaderHost)

        await lm.loadModel('api/view?filename=blake3%3Aabc', '3d/my-cube.obj')

        expect(getDisplayFileName).not.toHaveBeenCalled()
        expect(modelManager.originalFileName).toBe('my-cube')
        expect(meshLoad).toHaveBeenCalledWith(
          expect.anything(),
          expect.any(String),
          'blake3:abc',
          expect.any(Function),
          'obj',
        )
      })

      it('loads with the extension from a name the host looks up asynchronously', async () => {
        const getDisplayFileName = vi.fn(async () => '3d/tiger.glb')
        const { lm, modelManager } = makeLoaderManager({
          ...host,
          getDisplayFileName,
        })
        const model = new THREE.Object3D()
        meshLoad.mockResolvedValueOnce(loadResult(model))

        await expect(
          lm.loadModel('api/view?filename=blake3%3Aabc'),
        ).resolves.toBe('loaded')

        expect(getDisplayFileName).toHaveBeenCalledWith('blake3:abc')
        expect(meshLoad).toHaveBeenCalledWith(
          expect.anything(),
          expect.any(String),
          'blake3:abc',
          expect.any(Function),
          'glb',
        )
        expect(modelManager.setupModel).toHaveBeenCalledWith(model)
      })

      it.for([
        { name: 'resolves to no name', lookup: async () => undefined },
        {
          name: 'rejects',
          lookup: async (): Promise<string | undefined> => {
            throw new Error('lookup failed')
          },
        },
      ])(
        'reports an unknown type when the host lookup $name',
        async ({ lookup }) => {
          const { lm, eventManager } = makeLoaderManager({
            ...host,
            getDisplayFileName: lookup,
          })

          await expect(
            lm.loadModel('api/view?filename=blake3%3Aabc'),
          ).resolves.toBe('unknown-type')

          expect(meshLoad).not.toHaveBeenCalled()
          expect(eventManager.emitEvent).toHaveBeenCalledWith(
            'modelLoadingEnd',
            null,
          )
        },
      )

      it('cancels a load superseded while the host lookup is pending', async () => {
        let resolveName!: (name: string) => void
        const getDisplayFileName = vi.fn(
          () =>
            new Promise<string>((resolve) => {
              resolveName = resolve
            }),
        )
        const { lm, modelManager } = makeLoaderManager({
          ...host,
          getDisplayFileName,
        })
        const newerModel = new THREE.Object3D()
        meshLoad.mockResolvedValueOnce(loadResult(newerModel))

        const staleLoad = lm.loadModel('api/view?filename=blake3%3Aabc')
        await expect(lm.loadModel('api/view?filename=cube.glb')).resolves.toBe(
          'loaded',
        )
        resolveName('scan.splat')

        await expect(staleLoad).resolves.toBe('cancelled')
        expect(splatLoad).not.toHaveBeenCalled()
        expect(modelManager.setupModel).toHaveBeenCalledOnce()
        expect(modelManager.setupModel).toHaveBeenCalledWith(newerModel)
      })

      it('asks the host about the served name when originalFileName has no extension', async () => {
        const { loaderHost } = hostNaming({ 'blake3:abc': '3d/tiger.glb' })
        const { lm, modelManager } = makeLoaderManager(loaderHost)

        await lm.loadModel('api/view?filename=blake3%3Aabc', 'blake3:abc')

        expect(modelManager.originalFileName).toBe('blake3:abc')
        expect(meshLoad).toHaveBeenCalledWith(
          expect.anything(),
          expect.any(String),
          'blake3:abc',
          expect.any(Function),
          'glb',
        )
      })
    })

    it('passes setupModel the object returned by the adapter', async () => {
      const { lm, modelManager } = makeLoaderManager()
      const loaded = new THREE.Object3D()
      meshLoad.mockResolvedValueOnce(loadResult(loaded))

      await lm.loadModel('api/view?filename=cube.glb')

      expect(modelManager.setupModel).toHaveBeenCalledWith(loaded)
    })

    it('skips setupModel when the adapter returns null', async () => {
      const { lm, modelManager } = makeLoaderManager()
      meshLoad.mockResolvedValueOnce(null)

      await lm.loadModel('api/view?filename=cube.glb')

      expect(modelManager.setupModel).not.toHaveBeenCalled()
    })

    it('emits modelLoadingEnd when the load completes', async () => {
      const { lm, eventManager } = makeLoaderManager()
      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=cube.glb')

      expect(eventManager.emitEvent).toHaveBeenCalledWith(
        'modelLoadingEnd',
        null,
      )
    })

    it('forwards a decoded path and filename to the adapter', async () => {
      const { lm } = makeLoaderManager()
      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel(
        'api/view?type=output&subfolder=nested%2Fdir&filename=cube.glb',
      )

      expect(meshLoad).toHaveBeenCalledWith(
        expect.objectContaining({
          setOriginalModel: expect.any(Function),
          registerOriginalMaterial: expect.any(Function),
        }),
        'api/view?type=output&subfolder=nested%2Fdir&filename=',
        'cube.glb',
        expect.any(Function),
        'glb',
      )
    })

    it('defaults the path to type=input when no type param is given', async () => {
      const { lm } = makeLoaderManager()
      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=cube.glb')

      expect(meshLoad).toHaveBeenCalledWith(
        expect.anything(),
        'api/view?type=input&subfolder=&filename=',
        'cube.glb',
        expect.any(Function),
        'glb',
      )
    })

    it('routes .ply to the point-cloud adapter when the header does not look like 3DGS', async () => {
      vi.mocked(isGaussianSplatPLY).mockResolvedValue(false)
      const { lm } = makeLoaderManager()
      pointCloudLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=scan.ply')

      expect(pointCloudLoad).toHaveBeenCalled()
      expect(splatLoad).not.toHaveBeenCalled()
      expect(lm.getCurrentAdapter()?.kind).toBe('pointCloud')
    })

    it('reroutes .ply through the splat adapter when the header looks like 3DGS', async () => {
      vi.mocked(isGaussianSplatPLY).mockResolvedValue(true)
      const { lm } = makeLoaderManager()
      splatLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=scan.ply')

      expect(splatLoad).toHaveBeenCalled()
      expect(pointCloudLoad).not.toHaveBeenCalled()
      expect(lm.getCurrentAdapter()?.kind).toBe('splat')
    })

    it('shares a single fetch between matches() and load() so .ply is not re-downloaded', async () => {
      const buf = new ArrayBuffer(16)
      vi.mocked(fetchModelData).mockResolvedValueOnce(buf)
      vi.mocked(isGaussianSplatPLY).mockResolvedValue(true)
      const { lm } = makeLoaderManager()
      splatLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=scan.ply')

      expect(splatLoad).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        'scan.ply',
        expect.any(Function),
        'ply',
      )
      expect(fetchModelData).toHaveBeenCalledTimes(1)
    })

    it('forwards the caller signal to model data fetches', async () => {
      const controller = new AbortController()
      const { lm } = makeLoaderManager()

      await lm.loadModel('api/view?filename=scan.ply', undefined, {
        signal: controller.signal,
      })

      expect(fetchModelData).toHaveBeenCalledWith(
        host.fetchApi,
        'api/view?type=input&subfolder=&filename=',
        'scan.ply',
        controller.signal,
      )
    })

    it('classifies an aborted current request as cancelled without reporting it', async () => {
      const controller = new AbortController()
      const { lm, eventManager } = makeLoaderManager()
      meshLoad.mockImplementationOnce(async () => {
        controller.abort()
        throw new DOMException('The operation was aborted', 'AbortError')
      })

      await expect(
        lm.loadModel('api/view?filename=cube.glb', undefined, {
          signal: controller.signal,
        }),
      ).resolves.toBe('cancelled')

      expect(eventManager.emitEvent).toHaveBeenCalledWith(
        'modelLoadingEnd',
        null,
      )
      expect(console.error).not.toHaveBeenCalled()
    })

    it('cancels and disposes a load whose parse resolves after the caller aborted', async () => {
      const controller = new AbortController()
      const { lm, modelManager, eventManager } = makeLoaderManager()
      const geometry = new THREE.BufferGeometry()
      const material = new THREE.MeshBasicMaterial()
      const model = new THREE.Mesh(geometry, material)
      const disposeGeometry = vi.spyOn(geometry, 'dispose')
      const disposeMaterial = vi.spyOn(material, 'dispose')
      meshLoad.mockImplementationOnce(async (ctx: ModelLoadContext) => {
        controller.abort()
        ctx.setOriginalModel(model)
        return loadResult(model)
      })

      await expect(
        lm.loadModel('api/view?filename=cube.glb', undefined, {
          signal: controller.signal,
        }),
      ).resolves.toBe('cancelled')

      expect(modelManager.setupModel).not.toHaveBeenCalled()
      expect(modelManager.setOriginalModel).not.toHaveBeenCalled()
      expect(meshDisposeModel).toHaveBeenCalledWith(model)
      expect(disposeGeometry).toHaveBeenCalledOnce()
      expect(disposeMaterial).toHaveBeenCalledOnce()
      expect(eventManager.emitEvent).toHaveBeenCalledWith(
        'modelLoadingEnd',
        null,
      )
    })

    it('dispatches .ply via the adapter matches() tiebreaker, not extension order — a splat adapter whose matches() returns false yields to point-cloud', async () => {
      const modelManager =
        makeModelManagerStub() as unknown as ConstructorParameters<
          typeof LoaderManager
        >[0]
      const eventManager = makeEventManagerStub()
      // A splat adapter that ALSO claims '.ply' and is listed first.
      // Without matches(), it would short-circuit. With matches() returning
      // false (not a 3DGS PLY), the dispatcher must skip to the next
      // candidate (point cloud).
      const splatAdapter = {
        kind: 'splat' as const,
        extensions: ['ply', 'spz', 'splat', 'ksplat'] as const,
        capabilities: {} as never,
        matches: async (ext: string, fetchBytes: () => Promise<ArrayBuffer>) =>
          ext === 'ply' ? isGaussianSplatPLY(await fetchBytes()) : true,
        load: splatLoad,
      }
      const pointCloudAdapter = {
        kind: 'pointCloud' as const,
        extensions: ['ply'] as const,
        capabilities: {} as never,
        load: pointCloudLoad,
      }
      const lm = new LoaderManager(modelManager, eventManager, host, [
        splatAdapter,
        pointCloudAdapter,
      ])
      vi.mocked(isGaussianSplatPLY).mockResolvedValue(false)
      pointCloudLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      await lm.loadModel('api/view?filename=scan.ply')

      expect(pointCloudLoad).toHaveBeenCalled()
      expect(splatLoad).not.toHaveBeenCalled()
      expect(lm.getCurrentAdapter()?.kind).toBe('pointCloud')
    })

    it('reports adapter errors as failed and still emits modelLoadingEnd', async () => {
      const { lm, eventManager } = makeLoaderManager()
      meshLoad.mockRejectedValueOnce(new Error('parse failure: bad header'))

      await expect(lm.loadModel('api/view?filename=cube.glb')).resolves.toBe(
        'failed',
      )

      expect(eventManager.emitEvent).toHaveBeenCalledWith(
        'modelLoadingEnd',
        null,
      )
      expect(console.error).toHaveBeenCalled()
    })

    it.for([
      {
        name: 'a status code in the error message',
        error: new Error('fetch for "..." responded with 404: Not Found'),
      },
      {
        name: 'the response status on three.js HttpError',
        error: Object.assign(new Error('not found'), {
          response: { status: 404 },
        }),
      },
    ])('reports not-found from $name', async ({ error }) => {
      const { lm } = makeLoaderManager()
      meshLoad.mockRejectedValueOnce(error)

      await expect(lm.loadModel('api/view?filename=cube.glb')).resolves.toBe(
        'not-found',
      )
      expect(console.error).not.toHaveBeenCalled()
      expect(console.warn).toHaveBeenCalledWith('Model file not found:', error)
    })

    it('rejects with the load failure when silent is set', async () => {
      const { lm } = makeLoaderManager()
      meshLoad.mockRejectedValueOnce(new Error('parse failure: bad header'))

      await expect(
        lm.loadModel('api/view?filename=cube.glb', undefined, { silent: true }),
      ).rejects.toThrow('parse failure: bad header')
    })

    it('rejects on an undeterminable file type when silent is set', async () => {
      const { lm } = makeLoaderManager()

      await expect(
        lm.loadModel('api/view?type=output', undefined, { silent: true }),
      ).rejects.toThrow(/Unknown model file type/)
    })

    it('ends loading when a visible load has no file type', async () => {
      const { lm, eventManager } = makeLoaderManager()

      await expect(lm.loadModel('api/view?type=output')).resolves.toBe(
        'unknown-type',
      )

      expect(eventManager.emitEvent).toHaveBeenCalledWith(
        'modelLoadingEnd',
        null,
      )
    })

    it('rejects when no adapter claims the extension and silent is set', async () => {
      const { lm, modelManager } = makeLoaderManager()

      await expect(
        lm.loadModel('api/view?filename=scene.usdz', undefined, {
          silent: true,
        }),
      ).rejects.toThrow(/No model was produced/)
      expect(modelManager.setupModel).not.toHaveBeenCalled()
    })

    it('rejects when the URL carries no filename and silent is set', async () => {
      const { lm } = makeLoaderManager()

      await expect(
        lm.loadModel('api/view?type=output', 'scene.glb', { silent: true }),
      ).rejects.toThrow(/No model was produced/)
      expect(console.error).not.toHaveBeenCalled()
    })

    it('never embeds the requested URL in a silent load error, only the file type', async () => {
      const { lm } = makeLoaderManager()

      await expect(
        lm.loadModel(
          'api/view?filename=secret.usdz&token=abc123&subfolder=priv',
          undefined,
          { silent: true },
        ),
      ).rejects.toSatisfy((error: Error) => {
        expect(error.message).not.toMatch(/token=abc123|secret|priv/)
        return true
      })
    })

    it('disposes a stale result on a live (non-disposed) manager and never publishes its setOriginalModel write', async () => {
      const { lm, modelManager } = makeLoaderManager()

      let resolveFirst!: (value: THREE.Object3D) => void
      const firstLoad = new Promise<THREE.Object3D>((r) => {
        resolveFirst = r
      })
      const geometry = new THREE.BufferGeometry()
      const material = new THREE.MeshBasicMaterial()
      const firstModel = new THREE.Mesh(geometry, material)
      const disposeGeometry = vi.spyOn(geometry, 'dispose')
      const disposeMaterial = vi.spyOn(material, 'dispose')
      const secondModel = new THREE.Object3D()

      meshLoad.mockImplementationOnce((ctx) =>
        firstLoad.then((object) => {
          // Adapters call setOriginalModel synchronously during load(),
          // before loadModel can know this result will be superseded.
          ctx.setOriginalModel(object)
          return loadResult(object)
        }),
      )
      meshLoad.mockResolvedValueOnce(loadResult(secondModel))

      const firstPromise = lm.loadModel('api/view?filename=first.glb')
      const secondPromise = lm.loadModel('api/view?filename=second.glb')

      resolveFirst(firstModel)
      await Promise.all([firstPromise, secondPromise])

      expect(disposeGeometry).toHaveBeenCalledOnce()
      expect(disposeMaterial).toHaveBeenCalledOnce()
      expect(meshDisposeModel).toHaveBeenCalledWith(firstModel)
      expect(modelManager.setOriginalModel).not.toHaveBeenCalledWith(firstModel)
    })

    it('disposes textures held by a stale result material, not just the material itself', async () => {
      const { lm, modelManager } = makeLoaderManager()

      let resolveFirst!: (value: THREE.Object3D) => void
      const firstLoad = new Promise<THREE.Object3D>((r) => {
        resolveFirst = r
      })
      const geometry = new THREE.BufferGeometry()
      const map = new THREE.Texture()
      const normalMap = new THREE.Texture()
      const material = new THREE.MeshStandardMaterial({ map, normalMap })
      const firstModel = new THREE.Mesh(geometry, material)
      const disposeMap = vi.spyOn(map, 'dispose')
      const disposeNormalMap = vi.spyOn(normalMap, 'dispose')
      const secondModel = new THREE.Object3D()

      meshLoad.mockImplementationOnce((ctx) =>
        firstLoad.then((object) => {
          ctx.setOriginalModel(object)
          return loadResult(object)
        }),
      )
      meshLoad.mockResolvedValueOnce(loadResult(secondModel))

      const firstPromise = lm.loadModel('api/view?filename=first.glb')
      const secondPromise = lm.loadModel('api/view?filename=second.glb')

      resolveFirst(firstModel)
      await Promise.all([firstPromise, secondPromise])

      expect(disposeMap).toHaveBeenCalledOnce()
      expect(disposeNormalMap).toHaveBeenCalledOnce()
      expect(modelManager.setOriginalModel).not.toHaveBeenCalledWith(firstModel)
    })

    it('does not dispose textures on the shared standardMaterial', async () => {
      const { lm, modelManager } = makeLoaderManager()

      let resolveFirst!: (value: THREE.Object3D) => void
      const firstLoad = new Promise<THREE.Object3D>((r) => {
        resolveFirst = r
      })
      const geometry = new THREE.BufferGeometry()
      const sharedMap = new THREE.Texture()
      modelManager.standardMaterial.map = sharedMap
      const firstModel = new THREE.Mesh(geometry, modelManager.standardMaterial)
      const disposeSharedMap = vi.spyOn(sharedMap, 'dispose')
      const secondModel = new THREE.Object3D()

      meshLoad.mockImplementationOnce((ctx) =>
        firstLoad.then((object) => {
          ctx.setOriginalModel(object)
          return loadResult(object)
        }),
      )
      meshLoad.mockResolvedValueOnce(loadResult(secondModel))

      const firstPromise = lm.loadModel('api/view?filename=first.glb')
      const secondPromise = lm.loadModel('api/view?filename=second.glb')

      resolveFirst(firstModel)
      await Promise.all([firstPromise, secondPromise])

      expect(disposeSharedMap).not.toHaveBeenCalled()
    })

    it('discards the result of a stale load when a newer one has started', async () => {
      const { lm, modelManager, eventManager } = makeLoaderManager()

      let resolveFirst!: (value: THREE.Object3D) => void
      const firstLoad = new Promise<THREE.Object3D>((r) => {
        resolveFirst = r
      })
      const firstModel = new THREE.Object3D()
      firstModel.name = 'first'
      const secondModel = new THREE.Object3D()
      secondModel.name = 'second'

      meshLoad
        .mockImplementationOnce(() => firstLoad.then(loadResult))
        .mockResolvedValueOnce(loadResult(secondModel))

      const firstPromise = lm.loadModel('api/view?filename=first.glb')
      const secondPromise = lm.loadModel('api/view?filename=second.glb')

      resolveFirst(firstModel)

      await Promise.all([firstPromise, secondPromise])

      expect(modelManager.setupModel).toHaveBeenCalledTimes(1)
      expect(modelManager.setupModel).toHaveBeenCalledWith(secondModel)

      const endEmits = eventManager.emitEvent.mock.calls.filter(
        (call: unknown[]) => call[0] === 'modelLoadingEnd',
      )
      expect(endEmits).toHaveLength(1)
    })

    it('drops and disposes an in-flight load when disposed', async () => {
      const { lm, modelManager } = makeLoaderManager()
      let resolveLoad!: (value: ReturnType<typeof loadResult>) => void
      const pendingLoad = new Promise<ReturnType<typeof loadResult>>(
        (resolve) => {
          resolveLoad = resolve
        },
      )
      const geometry = new THREE.BufferGeometry()
      const material = new THREE.MeshBasicMaterial()
      const model = new THREE.Mesh(geometry, material)
      const disposeGeometry = vi.spyOn(geometry, 'dispose')
      const disposeMaterial = vi.spyOn(material, 'dispose')
      meshLoad.mockReturnValueOnce(pendingLoad)

      const load = lm.loadModel('api/view?filename=cube.glb')
      await vi.waitFor(() => expect(meshLoad).toHaveBeenCalledOnce())
      lm.dispose()
      resolveLoad(loadResult(model))

      await expect(load).resolves.toBe('cancelled')
      expect(modelManager.setupModel).not.toHaveBeenCalled()
      expect(disposeGeometry).toHaveBeenCalledOnce()
      expect(disposeMaterial).toHaveBeenCalledOnce()
    })

    it('does not start an adapter load after disposal during adapter selection', async () => {
      const { lm } = makeLoaderManager()
      let resolveFetch!: (value: ArrayBuffer) => void
      vi.mocked(fetchModelData).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFetch = resolve
        }),
      )

      const load = lm.loadModel('api/view?filename=scan.ply')
      await vi.waitFor(() => expect(fetchModelData).toHaveBeenCalledOnce())
      lm.dispose()
      resolveFetch(new ArrayBuffer(0))

      await expect(load).resolves.toBe('cancelled')
      expect(splatLoad).not.toHaveBeenCalled()
      expect(pointCloudLoad).not.toHaveBeenCalled()
    })

    it('cancels a load disposed while model setup is settling', async () => {
      const { lm, modelManager, eventManager } = makeLoaderManager()
      let resolveSetup!: () => void
      modelManager.setupModel.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          resolveSetup = resolve
        }),
      )
      meshLoad.mockResolvedValueOnce(loadResult(new THREE.Object3D()))

      const load = lm.loadModel('api/view?filename=cube.glb')
      await vi.waitFor(() =>
        expect(modelManager.setupModel).toHaveBeenCalledOnce(),
      )
      lm.dispose()
      resolveSetup()

      await expect(load).resolves.toBe('cancelled')
      expect(eventManager.emitEvent).not.toHaveBeenCalledWith(
        'modelLoadingEnd',
        null,
      )
    })

    it('drops a load that fails after disposal without alerting', async () => {
      const { lm, modelManager } = makeLoaderManager()
      let rejectLoad!: (reason: Error) => void
      meshLoad.mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectLoad = reject
        }),
      )

      const load = lm.loadModel('api/view?filename=cube.glb')
      await vi.waitFor(() => expect(meshLoad).toHaveBeenCalledOnce())
      lm.dispose()
      rejectLoad(new Error('connection reset'))

      await expect(load).resolves.toBe('cancelled')
      expect(modelManager.setupModel).not.toHaveBeenCalled()
    })

    it('drops a load started after disposal without alerting', async () => {
      const { lm, modelManager } = makeLoaderManager()
      lm.dispose()

      await expect(lm.loadModel('api/view?filename=cube.glb')).resolves.toBe(
        'cancelled',
      )
      expect(modelManager.setupModel).not.toHaveBeenCalled()
      expect(meshLoad).not.toHaveBeenCalled()
    })

    it('logs and drops the load when the URL is missing a filename param', async () => {
      const { lm, modelManager } = makeLoaderManager()

      await lm.loadModel('api/view?type=output', 'uploads/file.glb')

      expect(console.error).toHaveBeenCalledWith(
        'Missing filename in URL:',
        'api/view?type=output',
      )
      expect(modelManager.setupModel).not.toHaveBeenCalled()
    })

    it('proxies setOriginalModel and registerOriginalMaterial through the load context', async () => {
      const { lm, modelManager } = makeLoaderManager()
      let capturedCtx: ModelLoadContext | undefined
      meshLoad.mockImplementationOnce(async (ctx: ModelLoadContext) => {
        capturedCtx = ctx
        return new THREE.Object3D()
      })

      await lm.loadModel('api/view?filename=cube.glb')

      const mesh = new THREE.Mesh(
        new THREE.BufferGeometry(),
        new THREE.MeshBasicMaterial(),
      )
      const mat = new THREE.MeshStandardMaterial()
      capturedCtx!.setOriginalModel(mesh)
      capturedCtx!.registerOriginalMaterial(mesh, mat)

      expect(modelManager.setOriginalModel).toHaveBeenCalledWith(mesh)
      expect(modelManager.originalMaterials.get(mesh)).toBe(mat)
    })

    it('exposes modelManager.standardMaterial and materialMode via getters on the load context', async () => {
      const { lm, modelManager } = makeLoaderManager()
      modelManager.materialMode = 'wireframe'
      let capturedCtx: ModelLoadContext | undefined
      meshLoad.mockImplementationOnce(async (ctx: ModelLoadContext) => {
        capturedCtx = ctx
        return new THREE.Object3D()
      })

      await lm.loadModel('api/view?filename=cube.glb')

      expect(capturedCtx!.standardMaterial).toBe(modelManager.standardMaterial)
      expect(capturedCtx!.materialMode).toBe('wireframe')
    })

    it('suppresses alerts and modelLoadingEnd when a stale load throws', async () => {
      const { lm, eventManager } = makeLoaderManager()

      let rejectFirst!: (err: unknown) => void
      const firstLoad = new Promise<THREE.Object3D>((_, r) => {
        rejectFirst = r
      })

      meshLoad
        .mockImplementationOnce(() => firstLoad)
        .mockResolvedValueOnce(new THREE.Object3D())

      const firstPromise = lm.loadModel('api/view?filename=first.glb')
      const secondPromise = lm.loadModel('api/view?filename=second.glb')

      rejectFirst(new Error('stale failure'))

      await Promise.all([firstPromise, secondPromise])

      const endEmits = eventManager.emitEvent.mock.calls.filter(
        (call: unknown[]) => call[0] === 'modelLoadingEnd',
      )
      expect(endEmits).toHaveLength(1)
    })
  })
})
