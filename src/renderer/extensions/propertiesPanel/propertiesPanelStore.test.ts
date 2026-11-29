import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'

vi.mock(import('@/scripts/api'))

function useMenu(mode: 'Top' | 'Disabled') {
  useSettingStore().$patch({
    settingValues: {
      'Comfy.UseNewMenu': mode,
      'Comfy.RightSidePanel.IsOpen': false
    }
  })
}

describe('usePropertiesPanelStore', () => {
  it('opens on the requested tab', () => {
    useMenu('Top')
    const store = usePropertiesPanelStore()

    store.openPanel('info')

    expect(store.isOpen).toBe(true)
    expect(store.activeTab).toBe('info')
  })

  it('stays closed while the legacy menu is enabled', () => {
    useMenu('Disabled')
    const store = usePropertiesPanelStore()

    store.openPanel('info')

    expect(store.isOpen).toBe(false)
    expect(store.activeTab).toBe('parameters')
  })

  it('closes when the user switches to the legacy menu', async () => {
    useMenu('Top')
    const store = usePropertiesPanelStore()
    store.openPanel()

    await useSettingStore().set('Comfy.UseNewMenu', 'Disabled')
    await nextTick()

    expect(useSettingStore().get('Comfy.RightSidePanel.IsOpen')).toBe(false)
  })

  it('focuses a section on the parameters tab until it is cleared', () => {
    useMenu('Top')
    const store = usePropertiesPanelStore()
    store.openPanel('settings')

    store.focusSection('advanced-inputs')

    expect(store.isOpen).toBe(true)
    expect(store.activeTab).toBe('parameters')
    expect(store.focusedSection).toBe('advanced-inputs')

    store.clearFocusedSection()

    expect(store.focusedSection).toBeNull()
  })

  it.for([
    {
      leave: 'closing the panel',
      act: (store: ReturnType<typeof usePropertiesPanelStore>) =>
        store.closePanel()
    },
    {
      leave: 'switching tabs',
      act: (store: ReturnType<typeof usePropertiesPanelStore>) =>
        store.openPanel('info')
    }
  ])('drops an unhandled focused section after $leave', async ({ act }) => {
    useMenu('Top')
    const store = usePropertiesPanelStore()
    store.focusSection('advanced-inputs')
    await nextTick()

    act(store)
    await nextTick()

    expect(store.focusedSection).toBeNull()
  })

  it('does not record a focused section or open state while the legacy menu is enabled', () => {
    useMenu('Disabled')
    const store = usePropertiesPanelStore()

    store.focusSection('advanced-inputs')
    store.togglePanel()

    expect(store.focusedSection).toBeNull()
    expect(useSettingStore().get('Comfy.RightSidePanel.IsOpen')).toBe(false)
  })

  it('drops pending errors tab requests when the panel leaves the errors tab', async () => {
    useMenu('Top')
    const store = usePropertiesPanelStore()
    const requests = useErrorsTabRequestStore()
    store.openPanel('errors')
    requests.focusNode('7')
    requests.requestDetails(['execution:7'])
    await nextTick()

    store.openPanel('parameters')
    await nextTick()

    expect(requests.focusedNodeId).toBeNull()
    expect(requests.detailsRequest).toBeNull()
  })

  it('toggles open and closed', () => {
    useMenu('Top')
    const store = usePropertiesPanelStore()

    store.togglePanel()
    expect(store.isOpen).toBe(true)

    store.togglePanel()
    expect(store.isOpen).toBe(false)
  })
})
