import { getAssetFilename } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'

export const LOAD_VAE_NODE = 'VAELoader'
export const VAE_APPROX_FOLDER = 'vae_approx'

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
  return (
    !asset.tags.includes(VAE_APPROX_FOLDER) ||
    VIDEO_TAES.has(getAssetFilename(asset).replace(/\.[^.]+$/, ''))
  )
}
