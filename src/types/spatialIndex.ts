import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'

export interface QuadNodeDebugInfo {
  bounds: Bounds
  depth: number
  itemCount: number
  divided: boolean
  children?: QuadNodeDebugInfo[]
}

export interface SpatialIndexDebugInfo {
  size: number
  tree: QuadNodeDebugInfo
}
