import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'

export const V4_PACK_SCRIPT = '/extensions/v4-smoke-pack/main.js'
export const V4_PACK_RECORDS: ServedPack[] = [
  { segment: 'v4-smoke-pack', id: 'v4-smoke-pack', version: '1.0.0' }
]
export const V4_MODEL_LABEL = 'Model, labelled by a V4 pack'
export const V4_MODEL_COLOR = '#c08040'
export const V4_MENU_LABEL = 'Mark reviewed (V4 pack)'
export const V4_REVIEWED_TITLE = 'Reviewed by a V4 pack'
export const V4_BADGE_PENDING = 'V4 review pending'
export const V4_BADGE_REVIEWED = 'V4 review done'

export const v4PackSource = `
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
comfy.defs.extend(packId, 'KSampler', (builder) => {
  builder.onCreated((node, event) => {
    if (event.loading) return
    node.inputs.byName('model')?.modify({
      label: ${JSON.stringify(V4_MODEL_LABEL)},
      color: ${JSON.stringify(V4_MODEL_COLOR)}
    })
    node.addBadge(() => ({
      text:
        node.getTitle() === ${JSON.stringify(V4_REVIEWED_TITLE)}
          ? ${JSON.stringify(V4_BADGE_REVIEWED)}
          : ${JSON.stringify(V4_BADGE_PENDING)}
    }))
  })
  builder.addMenuItem({
    label: ${JSON.stringify(V4_MENU_LABEL)},
    run: (node) => node.setTitle(${JSON.stringify(V4_REVIEWED_TITLE)})
  })
})
`
