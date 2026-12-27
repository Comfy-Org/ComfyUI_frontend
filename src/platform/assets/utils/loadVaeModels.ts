import { getAssetFilename } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'

export const LOAD_VAE_NODE = 'VAELoader'
export const VAE_APPROX_FOLDER = 'vae_approx'
const VAE_FOLDER = 'vae'

/**
 * The files ComfyUI's Load VAE reads from `vae_approx`: `video_taes` in its
 * `nodes.py`. It rejects every other file in that folder, such as `taew2_1`.
 */
const VIDEO_TAES = new Set([
  'taehv',
  'lighttaew2_2',
  'lighttaew2_1',
  'lighttaehy1_5',
  'taeltx_2',
  'taeh3',
])

export function isLoadVaeModel(asset: AssetItem): boolean {
  if (isFullVae(asset)) return true
  const value = asset.loader_path ?? getAssetFilename(asset)
  return VIDEO_TAES.has(value.replace(/\.[^.]+$/, ''))
}

/** Whether Load VAE reads the file from `vae`, so it can be a node's default. */
export function isFullVae(asset: AssetItem): boolean {
  return asset.tags.includes(VAE_FOLDER)
}

/** Nodes that list `modelType` besides the ones mapped to that folder. */
export function extraNodesListing(modelType: string): string[] {
  return modelType === VAE_APPROX_FOLDER ? [LOAD_VAE_NODE] : []
}
