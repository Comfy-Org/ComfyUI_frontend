import { describe, expect, it } from 'vitest'

import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import type { BottomPanelExtension } from '@/types/extensionTypes'

describe('useBottomPanelStore', () => {
  it('should initialize with empty panels', () => {
    const store = useBottomPanelStore()

    expect(store.activePanel).toBeNull()
    expect(store.bottomPanelVisible).toBe(false)
    expect(store.bottomPanelTabs).toEqual([])
    expect(store.activeBottomPanelTab).toBeNull()
  })

  it('should register bottom panel tabs', () => {
    const store = useBottomPanelStore()
    const tab: BottomPanelExtension = {
      id: 'test-tab',
      title: 'Test Tab',
      component: {},
      type: 'vue',
      targetPanel: 'terminal',
    }

    store.registerBottomPanelTab(tab)

    expect(store.panels.terminal.tabs.find((t) => t.id === 'test-tab')).toEqual(
      tab,
    )
    expect(store.panels.terminal.activeTabId).toBe('test-tab')
  })

  it('should toggle panel visibility', () => {
    const store = useBottomPanelStore()
    const tab: BottomPanelExtension = {
      id: 'test-tab',
      title: 'Test Tab',
      component: {},
      type: 'vue',
      targetPanel: 'shortcuts',
    }

    store.registerBottomPanelTab(tab)

    expect(store.activePanel).toBeNull()

    store.togglePanel('shortcuts')
    expect(store.activePanel).toBe('shortcuts')
    expect(store.bottomPanelVisible).toBe(true)

    store.togglePanel('shortcuts')
    expect(store.activePanel).toBeNull()
    expect(store.bottomPanelVisible).toBe(false)
  })

  it('should switch between panel types', () => {
    const store = useBottomPanelStore()

    const terminalTab: BottomPanelExtension = {
      id: 'terminal-tab',
      title: 'Terminal',
      component: {},
      type: 'vue',
      targetPanel: 'terminal',
    }

    const shortcutsTab: BottomPanelExtension = {
      id: 'shortcuts-tab',
      title: 'Shortcuts',
      component: {},
      type: 'vue',
      targetPanel: 'shortcuts',
    }

    store.registerBottomPanelTab(terminalTab)
    store.registerBottomPanelTab(shortcutsTab)

    store.togglePanel('terminal')
    expect(store.activePanel).toBe('terminal')
    expect(store.activeBottomPanelTab?.id).toBe('terminal-tab')

    store.togglePanel('shortcuts')
    expect(store.activePanel).toBe('shortcuts')
    expect(store.activeBottomPanelTab?.id).toBe('shortcuts-tab')
  })

  it('should toggle specific tabs', () => {
    const store = useBottomPanelStore()
    const tab: BottomPanelExtension = {
      id: 'specific-tab',
      title: 'Specific Tab',
      component: {},
      type: 'vue',
      targetPanel: 'shortcuts',
    }

    store.registerBottomPanelTab(tab)

    store.toggleBottomPanelTab('specific-tab')
    expect(store.activePanel).toBe('shortcuts')
    expect(store.panels.shortcuts.activeTabId).toBe('specific-tab')

    store.toggleBottomPanelTab('specific-tab')
    expect(store.activePanel).toBeNull()
  })
})
