import { describe, expect, it } from 'vitest'

import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

const VIEWED = toRootGraphId('11111111-1111-4111-8111-111111111111')
const BACKGROUND = toRootGraphId('22222222-2222-4222-8222-222222222222')

describe('errorOverlayStore', () => {
  it("opens a background workflow's overlay without closing the viewed one", () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    const store = useErrorOverlayStore()
    store.showErrorOverlay(VIEWED)

    store.showErrorOverlayIfErrorsTabShown(BACKGROUND)

    expect(store.isErrorOverlayOpenFor(VIEWED)).toBe(true)
    expect(store.isErrorOverlayOpenFor(BACKGROUND)).toBe(true)
  })

  it('dismisses only the named workflow', () => {
    const store = useErrorOverlayStore()
    store.showErrorOverlay(VIEWED)
    store.showErrorOverlay(BACKGROUND)

    store.dismissErrorOverlay(BACKGROUND)

    expect(store.isErrorOverlayOpenFor(VIEWED)).toBe(true)
    expect(store.isErrorOverlayOpenFor(BACKGROUND)).toBe(false)
  })
})
