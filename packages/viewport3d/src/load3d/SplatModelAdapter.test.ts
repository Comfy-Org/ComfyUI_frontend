import * as THREE from 'three'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { ModelLoadContext } from './ModelAdapter'
import { SplatModelAdapter } from './SplatModelAdapter'

const splatMeshSpies = {
  ctor: vi.fn<(opts: { fileBytes: ArrayBuffer; fileName?: string }) => void>(),
  dispose: vi.fn(),
  getBoundingBox: vi.fn(
    () =>
      new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
  ),
  updateWorldMatrix: vi.fn(),
}

vi.mock(import('@sparkjsdev/spark'), async () => {
  const three = await import('three')
  return {
    SplatMesh: fromAny(
      class extends three.Object3D {
        initialized = Promise.resolve()
        override dispose = splatMeshSpies.dispose
        getBoundingBox = splatMeshSpies.getBoundingBox

        constructor(opts: { fileBytes: ArrayBuffer; fileName?: string }) {
          super()
          splatMeshSpies.ctor(opts)
        }

        override updateWorldMatrix(
          force: boolean,
          updateChildren: boolean,
        ): void {
          splatMeshSpies.updateWorldMatrix(force, updateChildren)
          super.updateWorldMatrix(force, updateChildren)
        }
      },
    ),
  }
})

function makeContext(): ModelLoadContext {
  return {
    setOriginalModel: vi.fn(),
    registerOriginalMaterial: vi.fn(),
    standardMaterial: new THREE.MeshStandardMaterial(),
    materialMode: 'original',
  }
}

const fetchBytes = async () => new ArrayBuffer(8)

describe('SplatModelAdapter', () => {
  it('exposes splat capabilities on the adapter', () => {
    const adapter = new SplatModelAdapter()
    expect(adapter.kind).toBe('splat')
    expect(adapter.capabilities.lighting).toBe(false)
    expect(adapter.capabilities.exportable).toBe(true)
    expect([...adapter.capabilities.materialModes]).toEqual([])
  })

  it('handles the Gaussian splat extensions', () => {
    const adapter = new SplatModelAdapter()
    expect([...adapter.extensions]).toEqual(['spz', 'splat', 'ksplat', 'ply'])
  })

  it('builds a SplatMesh from the fetched bytes and wraps it in a Group', async () => {
    const buf = new ArrayBuffer(128)
    const adapter = new SplatModelAdapter()
    const ctx = makeContext()

    const result = await adapter.load(
      ctx,
      '/api/view?',
      'scene.splat',
      () => Promise.resolve(buf),
      'splat',
    )

    expect(splatMeshSpies.ctor).toHaveBeenCalledWith({
      fileBytes: buf,
      fileName: 'scene.splat',
    })
    expect(result.object).toBeInstanceOf(THREE.Group)
    expect(result.object.children).toHaveLength(1)
    expect(result.capabilities.lighting).toBe(false)

    expect(ctx.setOriginalModel).toHaveBeenCalledTimes(1)
    expect(ctx.setOriginalModel).toHaveBeenCalledWith(result.object.children[0])
  })

  it.for([
    { filename: 'scene.splat', extension: 'splat', fileName: 'scene.splat' },
    { filename: 'Scene.PLY', extension: 'ply', fileName: 'Scene.PLY' },
    {
      filename: 'blake3:abc',
      extension: 'ksplat',
      fileName: 'blake3:abc.ksplat',
    },
    { filename: 'abc.bin', extension: 'spz', fileName: 'abc.bin.spz' },
  ])(
    'names the bytes $fileName for the splat decoder when resolved as $extension',
    async ({ filename, extension, fileName }) => {
      const buf = new ArrayBuffer(16)

      await new SplatModelAdapter().load(
        makeContext(),
        '/api/view?',
        filename,
        () => Promise.resolve(buf),
        extension,
      )

      expect(splatMeshSpies.ctor).toHaveBeenCalledWith({
        fileBytes: buf,
        fileName,
      })
    },
  )

  it('rotates the splat 180° around X (OpenCV → three.js convention)', async () => {
    const result = await new SplatModelAdapter().load(
      makeContext(),
      '/api/view?',
      'scene.splat',
      fetchBytes,
      'splat',
    )

    const splat = result.object.children[0]
    expect(splat.quaternion.x).toBe(1)
    expect(splat.quaternion.y).toBe(0)
    expect(splat.quaternion.z).toBe(0)
    expect(splat.quaternion.w).toBe(0)
  })

  it('keeps SPZ v4 (raw NGSP header) splats unrotated since they are stored Y-up', async () => {
    const v4Bytes = new Uint8Array([0x4e, 0x47, 0x53, 0x50, 4, 0, 0, 0]).buffer
    const result = await new SplatModelAdapter().load(
      makeContext(),
      '/api/view?',
      'scene.spz',
      () => Promise.resolve(v4Bytes),
      'spz',
    )

    expect(result.object.children[0].quaternion.toArray()).toEqual([0, 0, 0, 1])
  })

  it('still rotates gzip-wrapped SPZ (v1-3) splats 180° around X', async () => {
    const gzipBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00]).buffer
    const result = await new SplatModelAdapter().load(
      makeContext(),
      '/api/view?',
      'scene.spz',
      () => Promise.resolve(gzipBytes),
      'spz',
    )

    expect(result.object.children[0].quaternion.toArray()).toEqual([1, 0, 0, 0])
  })

  it('propagates fetch errors', async () => {
    const adapter = new SplatModelAdapter()
    await expect(
      adapter.load(
        makeContext(),
        '/api/view?',
        'scene.splat',
        () => Promise.reject(new Error('Failed to fetch model: 500')),
        'splat',
      ),
    ).rejects.toThrow('Failed to fetch model: 500')
  })

  describe('computeBounds', () => {
    it('returns the SplatMesh bounding box transformed to world space', async () => {
      const adapter = new SplatModelAdapter()
      const result = await adapter.load(
        makeContext(),
        '/api/view?',
        'scene.splat',
        fetchBytes,
        'splat',
      )
      const group = result.object
      const splat = group.children[0]
      splat.position.set(10, 0, 0)

      const bounds = adapter.computeBounds(group)

      expect(bounds).toBeInstanceOf(THREE.Box3)
      expect(splatMeshSpies.getBoundingBox).toHaveBeenCalledWith(false)
      expect(splatMeshSpies.updateWorldMatrix).toHaveBeenCalledWith(true, false)
      expect(
        bounds!.min.x,
        'the local [-1, 1] box is translated +10 on X by the world matrix',
      ).toBeCloseTo(9)
      expect(bounds!.max.x).toBeCloseTo(11)
    })

    it('returns null when the first child is not a SplatMesh', () => {
      const adapter = new SplatModelAdapter()
      const group = new THREE.Group()
      group.add(new THREE.Mesh())

      expect(adapter.computeBounds(group)).toBeNull()
    })
  })

  describe('disposeModel', () => {
    it('calls dispose on every SplatMesh in the model tree', async () => {
      const adapter = new SplatModelAdapter()
      const result = await adapter.load(
        makeContext(),
        '/api/view?',
        'scene.splat',
        fetchBytes,
        'splat',
      )

      adapter.disposeModel(result.object)

      expect(splatMeshSpies.dispose).toHaveBeenCalledOnce()
    })

    it('is a no-op when the tree has no SplatMesh', () => {
      const adapter = new SplatModelAdapter()
      const group = new THREE.Group()
      group.add(new THREE.Mesh())

      expect(() => adapter.disposeModel(group)).not.toThrow()
    })
  })

  describe('defaultCameraPose', () => {
    it('returns the (5,5,5) / (0,2.5,0) seat for self-sized splats', () => {
      const adapter = new SplatModelAdapter()
      const pose = adapter.defaultCameraPose()

      expect(pose.size.x).toBe(5)
      expect(pose.size.y).toBe(5)
      expect(pose.size.z).toBe(5)
      expect(pose.center.x).toBe(0)
      expect(pose.center.y).toBe(2.5)
      expect(pose.center.z).toBe(0)
    })
  })
})
