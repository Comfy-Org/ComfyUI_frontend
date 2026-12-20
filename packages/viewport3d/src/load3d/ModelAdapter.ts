import type * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader'

import type { Load3dHost, MaterialMode } from './interfaces'

export interface ModelLoadContext {
  setOriginalModel(model: THREE.Object3D | THREE.BufferGeometry | GLTF): void
  registerOriginalMaterial(
    mesh: THREE.Mesh,
    material: THREE.Material | THREE.Material[],
  ): void
  readonly standardMaterial: THREE.MeshStandardMaterial
  readonly materialMode: MaterialMode
}

type ModelAdapterKind = 'mesh' | 'pointCloud' | 'splat'

export interface ModelAdapterCapabilities {
  fitToViewer: boolean
  requiresMaterialRebuild: boolean
  gizmoTransform: boolean
  lighting: boolean
  exportable: boolean
  materialModes: readonly MaterialMode[]
  fitTargetSize: number
}

export const DEFAULT_MODEL_CAPABILITIES: ModelAdapterCapabilities = {
  fitToViewer: true,
  requiresMaterialRebuild: false,
  gizmoTransform: true,
  lighting: true,
  exportable: true,
  materialModes: ['original', 'clay', 'normal', 'wireframe'],
  fitTargetSize: 5,
}

export type ModelLoadResult = {
  object: THREE.Object3D
  capabilities: ModelAdapterCapabilities
}

export type AdapterRef = {
  current: ModelAdapter | null
  capabilities: ModelAdapterCapabilities | null
}

export const createAdapterRef = (): AdapterRef => ({
  current: null,
  capabilities: null,
})

export interface ModelAdapter {
  readonly kind: ModelAdapterKind
  readonly extensions: readonly string[]
  readonly capabilities: ModelAdapterCapabilities
  matches?(
    extension: string,
    fetchBytes: () => Promise<ArrayBuffer>,
  ): Promise<boolean>
  load(
    ctx: ModelLoadContext,
    path: string,
    filename: string,
    fetchBytes: () => Promise<ArrayBuffer>,
    extension: string,
  ): Promise<ModelLoadResult | null>
  computeBounds?(model: THREE.Object3D): THREE.Box3 | null
  disposeModel?(model: THREE.Object3D): void
  defaultCameraPose?(): { size: THREE.Vector3; center: THREE.Vector3 }
}

export function fileExtensionOf(name: string): string | undefined {
  const baseName = name.slice(name.lastIndexOf('/') + 1)
  const dot = baseName.lastIndexOf('.')
  return dot === -1 ? undefined : baseName.slice(dot + 1).toLowerCase()
}

export function isNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (
    'response' in error &&
    typeof error.response === 'object' &&
    error.response !== null &&
    'status' in error.response &&
    error.response.status === 404
  ) {
    return true
  }
  return /\b404\b/.test(error.message)
}

export async function fetchModelData(
  fetchApi: Load3dHost['fetchApi'],
  path: string,
  filename: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const route = '/' + path.replace(/^api\//, '') + encodeURIComponent(filename)
  const response = await fetchApi(route, { signal })
  if (!response.ok) {
    throw new Error(`Failed to fetch model: ${response.status}`)
  }
  return response.arrayBuffer()
}
