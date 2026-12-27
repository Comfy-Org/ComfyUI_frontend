import * as THREE from 'three'
import type {
  GLTFLoaderPlugin,
  GLTFParser,
} from 'three/examples/jsm/loaders/GLTFLoader'

import { materialTextures, setMaterialTexture } from './materialTextures'

export const MAX_PREVIEW_TEXTURE_SIZE = 2048

interface FullResolutionSource {
  blob: Blob
  options: ImageBitmapOptions
}

const fullResolutionSources = new WeakMap<ImageBitmap, FullResolutionSource>()
let decodeQueue: Promise<unknown> = Promise.resolve()

function enqueueDecode<T>(task: () => Promise<T>): Promise<T> {
  const run = decodeQueue.then(task)
  decodeQueue = run.catch(() => undefined)
  return run
}

export function previewTextureSize(
  width: number,
  height: number,
  maxSize: number = MAX_PREVIEW_TEXTURE_SIZE,
): { width: number; height: number } | null {
  const longest = Math.max(width, height)
  if (longest <= maxSize) return null
  const scale = maxSize / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

async function decodePreviewBitmap(
  blob: Blob,
  options: ImageBitmapOptions,
): Promise<ImageBitmap> {
  const decodeOptions = { ...options, colorSpaceConversion: 'none' as const }
  const full = await createImageBitmap(blob, decodeOptions)
  const size = previewTextureSize(full.width, full.height)
  if (!size) return full
  try {
    const preview = await createImageBitmap(full, {
      premultiplyAlpha: options.premultiplyAlpha,
      colorSpaceConversion: 'none',
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: 'high',
    })
    fullResolutionSources.set(preview, { blob, options: decodeOptions })
    return preview
  } finally {
    full.close()
  }
}

class PreviewImageBitmapLoader extends THREE.ImageBitmapLoader {
  override load(
    url: string,
    onLoad?: (data: ImageBitmap) => void,
    _onProgress?: (event: ProgressEvent) => void,
    onError?: (err: unknown) => void,
  ): void {
    const resolved = this.manager.resolveURL(this.path + url)
    const init: RequestInit = {
      credentials: this.crossOrigin === 'anonymous' ? 'same-origin' : 'include',
      headers: this.requestHeader,
      signal: this.manager.abortController.signal,
    }
    const options = { ...this.options }
    this.manager.itemStart(resolved)
    void fetch(resolved, init)
      .then((response) => response.blob())
      .then((blob) => enqueueDecode(() => decodePreviewBitmap(blob, options)))
      .then(
        (bitmap) => onLoad?.(bitmap),
        (error: unknown) => {
          onError?.(error)
          this.manager.itemError(resolved)
        },
      )
      .finally(() => this.manager.itemEnd(resolved))
  }
}

export function previewTexturesPlugin(parser: GLTFParser): GLTFLoaderPlugin {
  const current = parser.textureLoader
  if (current instanceof THREE.ImageBitmapLoader) {
    parser.textureLoader = new PreviewImageBitmapLoader(current.manager)
      .setOptions(current.options)
      .setCrossOrigin(current.crossOrigin)
      .setRequestHeader(current.requestHeader)
  }
  return { name: 'COMFY_preview_textures' }
}

function fullResolutionSourceOf(
  texture: THREE.Texture,
): FullResolutionSource | undefined {
  return texture.image instanceof ImageBitmap
    ? fullResolutionSources.get(texture.image)
    : undefined
}

function renderablesOf(
  model: THREE.Object3D,
): Array<THREE.Mesh | THREE.Points | THREE.Line> {
  const renderables: Array<THREE.Mesh | THREE.Points | THREE.Line> = []
  model.traverse((child) => {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Points ||
      child instanceof THREE.Line
    )
      renderables.push(child)
  })
  return renderables
}

export async function withFullResolutionTextures<T>(
  model: THREE.Object3D,
  task: () => Promise<T>,
): Promise<T> {
  const restoredImages = new Map<
    FullResolutionSource,
    THREE.TextureSource<ImageBitmap>
  >()
  const restoredTextures = new Map<THREE.Texture, THREE.Texture>()
  const restoredMaterials = new Map<THREE.Material, THREE.Material>()

  const fullImage = async (
    source: FullResolutionSource,
  ): Promise<THREE.TextureSource<ImageBitmap>> => {
    const cached = restoredImages.get(source)
    if (cached) return cached
    const full = new THREE.TextureSource(
      await createImageBitmap(source.blob, source.options),
    )
    restoredImages.set(source, full)
    return full
  }

  const restoreTexture = async (
    texture: THREE.Texture,
    source: FullResolutionSource,
  ): Promise<THREE.Texture> => {
    const known = restoredTextures.get(texture)
    if (known) return known
    const full = texture.clone()
    full.source = await fullImage(source)
    restoredTextures.set(texture, full)
    return full
  }

  const restoreMaterial = async (
    material: THREE.Material,
  ): Promise<THREE.Material> => {
    const known = restoredMaterials.get(material)
    if (known) return known
    const restorable = materialTextures(material).flatMap(
      ([property, texture]) => {
        const source = fullResolutionSourceOf(texture)
        return source ? [{ property, texture, source }] : []
      },
    )
    if (restorable.length === 0) return material
    const copy = material.clone()
    for (const { property, texture, source } of restorable) {
      setMaterialTexture(copy, property, await restoreTexture(texture, source))
    }
    restoredMaterials.set(material, copy)
    return copy
  }

  const originals = new Map<
    THREE.Mesh | THREE.Points | THREE.Line,
    THREE.Material | THREE.Material[]
  >()
  try {
    for (const child of renderablesOf(model)) {
      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material]
      const restored: THREE.Material[] = []
      for (const material of materials) {
        restored.push(await restoreMaterial(material))
      }
      originals.set(child, child.material)
      child.material = Array.isArray(child.material) ? restored : restored[0]
    }
    return await task()
  } finally {
    for (const [child, material] of originals) child.material = material
    for (const image of restoredImages.values()) image.data.close()
  }
}
