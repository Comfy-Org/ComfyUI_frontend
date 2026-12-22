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

export function isLoadVaeVideoTae(filename: string): boolean {
  return VIDEO_TAES.has(filename.replace(/\.[^.]+$/, ''))
}
