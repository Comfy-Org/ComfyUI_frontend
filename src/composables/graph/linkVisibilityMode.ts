import { LiteGraph } from '@comfyorg/litegraph/litegraph'

import { useSettingStore } from '@/platform/settings/settingStore'

export type LinkVisibilityMode = 'hideHidden' | 'showAll' | 'hideAll'

const nextMode: Record<LinkVisibilityMode, LinkVisibilityMode> = {
  hideHidden: 'showAll',
  showAll: 'hideAll',
  hideAll: 'hideHidden',
}

let lastVisibleRenderMode = LiteGraph.SPLINE_LINK

export function getLinkVisibilityMode(): LinkVisibilityMode {
  const settingStore = useSettingStore()
  if (settingStore.get('Comfy.LinkRenderMode') === LiteGraph.HIDDEN_LINK)
    return 'hideAll'
  return settingStore.get('Comfy.Canvas.RevealHiddenLinks')
    ? 'showAll'
    : 'hideHidden'
}

export async function setLinkVisibilityMode(
  mode: LinkVisibilityMode,
): Promise<void> {
  const settingStore = useSettingStore()
  const renderMode = settingStore.get('Comfy.LinkRenderMode')
  if (mode === 'hideAll' && renderMode !== LiteGraph.HIDDEN_LINK) {
    lastVisibleRenderMode = renderMode
    await settingStore.set('Comfy.LinkRenderMode', LiteGraph.HIDDEN_LINK)
  } else if (mode !== 'hideAll' && renderMode === LiteGraph.HIDDEN_LINK) {
    await settingStore.set('Comfy.LinkRenderMode', lastVisibleRenderMode)
  }
  await settingStore.set('Comfy.Canvas.RevealHiddenLinks', mode === 'showAll')
}

export function cycleLinkVisibilityMode(): Promise<void> {
  return setLinkVisibilityMode(nextMode[getLinkVisibilityMode()])
}
