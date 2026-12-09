import { t } from '@/platform/extApi/schema'
import {
  defineComponent,
  defineNodeSpec,
  defineSetting
} from '@/platform/extApi/tokens'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

/** Optional Python V3 `io.Schema` -> TS generated node spec (progressive strictness). */
export const VideoExportSpec = defineNodeSpec('VideoExport', {
  widgets: {
    format: t.enum(['mp4', 'gif', 'webp'], { default: 'mp4' }),
    crf: t.number({ min: 0, max: 51, default: 19 }),
    loop_count: t.number({ min: 0, max: 100, default: 0 })
  },
  inputs: ['images'],
  outputs: ['VHS_VIDEO_STREAM']
})

export const VideoExportEnabled = defineSetting(
  'hybridVideo:smartControls',
  t.boolean({
    name: 'Hide incompatible codec widgets',
    category: ['HybridVideo', 'UI'],
    default: true
  })
)

export const VideoExportPreset = defineComponent('hybridVideo:preset', {
  target: 'node',
  persist: true,
  schema: t.object({
    presetId: t.string(),
    pinned: t.boolean()
  }),
  migrateLegacy: (legacy) =>
    typeof legacy.legacyPreset === 'string'
      ? { presetId: legacy.legacyPreset, pinned: false }
      : undefined
})

/**
 * Proposal H — Op 2 & Op 8 (`VideoExport`):
 * Demonstrates zero-cast Python NodeSpec widget inference, compile-time read-only
 * `ctx.present.forNode`, monotone lattice composition, typed tokens, and corpus
 * size constraints + custom slot colors.
 */
export const activateVideoExportHybrid: SimulacrumActivate = (ctx) => {
  ctx.settings.register(VideoExportEnabled)
  ctx.components.register(VideoExportPreset)
  ctx.defs.setTypeColor('VHS_VIDEO_STREAM', '#38bdf8')

  ctx.present.forNode(VideoExportSpec, (node) => {
    if (!ctx.settings.get(VideoExportEnabled)) return undefined
    const { format } = node.widgets
    return {
      node: {
        minSize: [320, 220],
        resizable: true,
        fitHeight: true
      },
      slots: {
        VHS_VIDEO_STREAM: { color: '#38bdf8', shape: 'box' }
      },
      widgets: {
        crf: format === 'gif' ? { state: 'hidden' } : { state: 'visible' },
        loop_count:
          format === 'mp4'
            ? { state: 'disabled', reason: 'MP4 does not support looping' }
            : { state: 'visible' }
      }
    }
  })
}
