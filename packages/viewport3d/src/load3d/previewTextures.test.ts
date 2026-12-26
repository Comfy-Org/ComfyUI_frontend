import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader'
import type { GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  MAX_PREVIEW_TEXTURE_SIZE,
  previewTextureSize,
  previewTexturesPlugin,
  withFullResolutionTextures,
} from './previewTextures'

class FakeImageBitmap {
  readonly close = vi.fn()
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
}

function imageResponse(width: number, height: number): Response {
  return new Response(new Blob([], { type: `image/x-${width}x${height}` }))
}

function sizeOfBlob(blob: Blob): [number, number] {
  const [width, height] = blob.type.replace('image/x-', '').split('x')
  return [Number(width), Number(height)]
}

const createImageBitmapMock = vi.fn(
  async (
    source: Blob | FakeImageBitmap,
    options?: ImageBitmapOptions,
  ): Promise<FakeImageBitmap> =>
    source instanceof Blob
      ? new FakeImageBitmap(...sizeOfBlob(source))
      : new FakeImageBitmap(
          options?.resizeWidth ?? 0,
          options?.resizeHeight ?? 0,
        ),
)

async function textureParser(images: string[]): Promise<GLTFParser> {
  let captured: GLTFParser | undefined
  const loader = new GLTFLoader()
    .register(previewTexturesPlugin)
    .register((parser) => {
      captured = parser
      return { name: 'capture_parser' }
    })
  await loader.parseAsync(
    JSON.stringify({
      asset: { version: '2.0' },
      images: images.map((uri) => ({ uri })),
      textures: images.map((_, source) => ({ source })),
    }),
    '/models/',
  )
  if (!captured) throw new Error('GLTFLoader did not create a parser')
  return captured
}

function bitmapOf(texture: THREE.Texture): FakeImageBitmap {
  if (!(texture.image instanceof FakeImageBitmap))
    throw new Error('texture has no bitmap image')
  return texture.image
}

const fetchMock = vi.mocked(fetch)

beforeEach(() => {
  vi.stubGlobal('ImageBitmap', FakeImageBitmap)
  vi.stubGlobal('createImageBitmap', createImageBitmapMock)
})

describe('previewTextureSize', () => {
  it.for([
    { width: 1024, height: 512, expected: null },
    { width: 2048, height: 2048, expected: null },
    { width: 8192, height: 8192, expected: { width: 2048, height: 2048 } },
    { width: 8192, height: 4096, expected: { width: 2048, height: 1024 } },
    { width: 1000, height: 4096, expected: { width: 500, height: 2048 } },
    { width: 10000, height: 1, expected: { width: 2048, height: 1 } },
  ])(
    'fits $width x $height into the preview limit as $expected',
    ({ width, height, expected }) => {
      expect(previewTextureSize(width, height)).toEqual(expected)
    },
  )
})

describe('previewTexturesPlugin', () => {
  it('downsizes a texture over the limit and releases the full decode', async () => {
    fetchMock.mockResolvedValue(imageResponse(8192, 4096))
    const parser = await textureParser(['albedo.jpg'])

    const texture = await parser.loadTexture(0)

    const preview = bitmapOf(texture)
    expect([preview.width, preview.height]).toEqual([
      MAX_PREVIEW_TEXTURE_SIZE,
      MAX_PREVIEW_TEXTURE_SIZE / 2,
    ])
    const full = createImageBitmapMock.mock.results[0].value
    await expect(full).resolves.toMatchObject({ width: 8192 })
    expect((await full).close).toHaveBeenCalledOnce()
    expect(createImageBitmapMock).toHaveBeenLastCalledWith(
      await full,
      expect.objectContaining({
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
        resizeQuality: 'high',
      }),
    )
    expect(fetchMock).toHaveBeenCalledWith('/models/albedo.jpg', {
      credentials: 'same-origin',
      headers: {},
      signal: expect.any(AbortSignal),
    })
  })

  it('cancels its texture requests when the loading manager aborts', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
    )
    const parser = await textureParser(['slow.png'])

    const texture = parser.loadTexture(0)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    parser.textureLoader.manager.abort()

    await expect(texture).resolves.toBeNull()
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })

  it('keeps a texture within the limit as decoded', async () => {
    fetchMock.mockResolvedValue(imageResponse(1024, 1024))
    const parser = await textureParser(['small.png'])

    const texture = await parser.loadTexture(0)

    expect(bitmapOf(texture)).toMatchObject({ width: 1024, height: 1024 })
    expect(bitmapOf(texture).close).not.toHaveBeenCalled()
    expect(createImageBitmapMock).toHaveBeenCalledOnce()
  })

  it('decodes one texture at a time', async () => {
    fetchMock.mockImplementation(async () => imageResponse(512, 512))
    let releaseFirst: (bitmap: FakeImageBitmap) => void = () => {}
    createImageBitmapMock.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseFirst = resolve
      }),
    )
    const parser = await textureParser(['a.png', 'b.png'])

    const both = Promise.all([parser.loadTexture(0), parser.loadTexture(1)])
    await vi.waitFor(() => expect(createImageBitmapMock).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(createImageBitmapMock).toHaveBeenCalledOnce()
    releaseFirst(new FakeImageBitmap(512, 512))

    await expect(both).resolves.toHaveLength(2)
    expect(createImageBitmapMock).toHaveBeenCalledTimes(2)
  })

  it('decodes other textures while one request is still pending', async () => {
    fetchMock
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(imageResponse(256, 256))
    const parser = await textureParser(['stalled.png', 'fine.png'])

    void parser.loadTexture(0)
    const fine = await parser.loadTexture(1)

    expect(bitmapOf(fine)).toMatchObject({ width: 256 })
  })

  it('keeps decoding after a texture fails', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(imageResponse(256, 256))
    const parser = await textureParser(['broken.png', 'fine.png'])

    const [broken, fine] = await Promise.all([
      parser.loadTexture(0),
      parser.loadTexture(1),
    ])

    expect(broken).toBeNull()
    expect(bitmapOf(fine)).toMatchObject({ width: 256 })
  })

  it('leaves a non-bitmap texture loader in place', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    const parser = await textureParser([])

    expect(parser.textureLoader).toBeInstanceOf(THREE.TextureLoader)
  })
})

describe('withFullResolutionTextures', () => {
  it('exports full resolution copies without touching the scene materials', async () => {
    fetchMock.mockImplementation(async () => imageResponse(8192, 8192))
    const parser = await textureParser(['albedo.jpg'])
    const preview = await parser.loadTexture(0)
    const textured = new THREE.MeshStandardMaterial({ map: preview })
    const plain = new THREE.MeshBasicMaterial()
    const geometry = new THREE.BoxGeometry()
    const model = new THREE.Group().add(
      new THREE.Mesh(geometry, textured),
      new THREE.Mesh(geometry, [textured, plain]),
    )
    createImageBitmapMock.mockClear()

    const seen = await withFullResolutionTextures(model, async () =>
      model.children.flatMap((child) =>
        child instanceof THREE.Mesh ? [child.material].flat() : [],
      ),
    )

    const [first, second, untouched] = seen
    expect(first).toBe(second)
    expect(first).not.toBe(textured)
    expect(untouched).toBe(plain)
    expect(first).toMatchObject({ map: { image: { width: 8192 } } })
    expect(bitmapOf(first.map)).not.toBe(bitmapOf(preview))
    expect(bitmapOf(first.map).close).toHaveBeenCalledOnce()
    expect(textured.map).toBe(preview)
    expect(bitmapOf(preview).width).toBe(MAX_PREVIEW_TEXTURE_SIZE)
    expect(createImageBitmapMock).toHaveBeenCalledOnce()
  })

  it.for([
    { outcome: 'the task resolves', failDecode: false, failTask: false },
    { outcome: 'the task rejects', failDecode: false, failTask: true },
    { outcome: 'a later decode fails', failDecode: true, failTask: false },
  ])(
    'puts the original materials back when $outcome',
    async ({ failDecode, failTask }) => {
      fetchMock.mockImplementation(async () => imageResponse(4096, 4096))
      const parser = await textureParser(['a.jpg', 'b.jpg'])
      const materials = [
        new THREE.MeshStandardMaterial({ map: await parser.loadTexture(0) }),
        new THREE.MeshStandardMaterial({ map: await parser.loadTexture(1) }),
      ]
      const meshes = materials.map(
        (material) => new THREE.Mesh(new THREE.BoxGeometry(), material),
      )
      const model = new THREE.Group().add(...meshes)
      const decoded: FakeImageBitmap[] = []
      createImageBitmapMock.mockClear()
      createImageBitmapMock.mockImplementation(async () => {
        if (failDecode && decoded.length === 1) throw new Error('decode failed')
        const bitmap = new FakeImageBitmap(4096, 4096)
        decoded.push(bitmap)
        return bitmap
      })

      const [settled] = await Promise.allSettled([
        withFullResolutionTextures(model, async () => {
          if (failTask) throw new Error('export failed')
        }),
      ])

      expect(settled.status).toBe(
        failDecode || failTask ? 'rejected' : 'fulfilled',
      )
      expect(meshes[0].material).toBe(materials[0])
      expect(meshes[1].material).toBe(materials[1])
      for (const bitmap of decoded) expect(bitmap.close).toHaveBeenCalledOnce()
    },
  )

  it('restores a texture shared by several slots and materials as one texture', async () => {
    fetchMock.mockImplementation(async () => imageResponse(4096, 4096))
    const parser = await textureParser(['orm.jpg'])
    const shared = await parser.loadTexture(0)
    const materials = [
      new THREE.MeshStandardMaterial({
        metalnessMap: shared,
        roughnessMap: shared,
      }),
      new THREE.MeshStandardMaterial({ map: shared }),
    ]
    const model = new THREE.Group().add(
      ...materials.map(
        (material) => new THREE.Mesh(new THREE.BoxGeometry(), material),
      ),
    )
    createImageBitmapMock.mockClear()

    const [first, second] = await withFullResolutionTextures(model, async () =>
      model.children.flatMap((child) =>
        child instanceof THREE.Mesh ? [child.material] : [],
      ),
    )

    expect(first.metalnessMap).toBe(first.roughnessMap)
    expect(second.map).toBe(first.metalnessMap)
    expect(bitmapOf(second.map).width).toBe(4096)
    expect(createImageBitmapMock).toHaveBeenCalledOnce()
  })

  it('runs the task unchanged when no texture was downsized', async () => {
    const material = new THREE.MeshStandardMaterial({
      map: new THREE.Texture(),
    })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material)

    await expect(
      withFullResolutionTextures(mesh, async () => mesh.material),
    ).resolves.toBe(material)
    expect(createImageBitmapMock).not.toHaveBeenCalled()
  })
})
