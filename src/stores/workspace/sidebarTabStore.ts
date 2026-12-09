import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { t, te } from '@/i18n'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'

export const useSidebarTabStore = defineStore('sidebarTab', () => {
  const sidebarTabs = ref<SidebarTabExtension[]>([])
  const sourceExtensionNames = ref<Record<string, string>>({})
  const activeSidebarTabId = ref<string | null>(null)

  const activeSidebarTab = computed<SidebarTabExtension | null>(() => {
    return (
      sidebarTabs.value.find((tab) => tab.id === activeSidebarTabId.value) ??
      null
    )
  })

  const toggleSidebarTab = (tabId: string) => {
    activeSidebarTabId.value = activeSidebarTabId.value === tabId ? null : tabId
  }

  let registeringExtensionName: string | undefined

  /**
   * Attributes tabs registered synchronously inside `run` to `extensionName`,
   * whichever `app` reference the extension registers them through.
   */
  const attributeRegistrationsTo = <T>(
    extensionName: string,
    run: () => T
  ): T => {
    const previous = registeringExtensionName
    registeringExtensionName = extensionName
    try {
      return run()
    } finally {
      registeringExtensionName = previous
    }
  }

  const insertSidebarTab = (
    tabs: SidebarTabExtension[],
    tab: SidebarTabExtension,
    options?: { prepend?: boolean; before?: string }
  ): SidebarTabExtension[] => {
    if (options?.prepend) return [tab, ...tabs]
    if (options?.before) {
      const beforeIndex = tabs.findIndex(
        (existing) => existing.id === options.before
      )
      if (beforeIndex !== -1) {
        return [...tabs.slice(0, beforeIndex), tab, ...tabs.slice(beforeIndex)]
      }
    }
    return [...tabs, tab]
  }

  const registerSidebarTab = (
    tab: SidebarTabExtension,
    options?: { prepend?: boolean; before?: string },
    sourceExtensionName?: string
  ) => {
    const source = sourceExtensionName ?? registeringExtensionName
    if (source) {
      sourceExtensionNames.value[tab.id] = source
    }
    sidebarTabs.value = insertSidebarTab(sidebarTabs.value, tab, options)

    // Generate label in format "Toggle X Sidebar"
    const labelFunction = () => {
      const tabTitle = te(tab.title) ? t(tab.title) : tab.title
      return `Toggle ${tabTitle} Sidebar`
    }
    const tooltipFunction = tab.tooltip
      ? te(tab.tooltip)
        ? () => t(String(tab.tooltip))
        : tab.tooltip
      : undefined

    const menubarLabelFunction = () => {
      const menubarLabelKeys: Record<string, string> = {
        projects: 'sideToolbar.projects',
        'node-library': 'sideToolbar.nodeLibrary',
        'model-library': 'sideToolbar.modelLibrary',
        workflows: 'sideToolbar.workflows',
        assets: 'sideToolbar.assets',
        'job-history': 'queue.jobHistory'
      }

      const key = menubarLabelKeys[tab.id]
      if (key && te(key)) {
        return t(key)
      }

      return tab.title
    }

    useCommandStore().registerCommand({
      id: `Workspace.ToggleSidebarTab.${tab.id}`,
      icon: typeof tab.icon === 'string' ? tab.icon : undefined,
      label: labelFunction,
      menubarLabel: menubarLabelFunction,
      tooltip: tooltipFunction,
      versionAdded: '1.3.9',
      category: 'view-controls' as const,
      function: async () => {
        if (await tab.onToggle?.()) return
        toggleSidebarTab(tab.id)
      },
      active: () => activeSidebarTab.value?.id === tab.id,
      source: 'System'
    })
  }

  const unregisterSidebarTab = (id: string) => {
    const index = sidebarTabs.value.findIndex((tab) => tab.id === id)
    if (index !== -1) {
      const tab = sidebarTabs.value[index]
      if (tab.type === 'custom' && tab.destroy) {
        tab.destroy()
      }
      const newSidebarTabs = [...sidebarTabs.value]
      newSidebarTabs.splice(index, 1)
      sidebarTabs.value = newSidebarTabs
      if (activeSidebarTabId.value === id) {
        activeSidebarTabId.value = null
      }
      delete sourceExtensionNames.value[id]
    }
  }

  const getSourceExtensionName = (id: string) => sourceExtensionNames.value[id]

  return {
    sidebarTabs,
    activeSidebarTabId,
    activeSidebarTab,
    toggleSidebarTab,
    attributeRegistrationsTo,
    getSourceExtensionName,
    registerSidebarTab,
    unregisterSidebarTab
  }
})
