import { isDesktop } from '@/platform/distribution/types'
import { useShortcutsTab } from '@/platform/keybindings/composables/useShortcutsTab'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'

export async function registerCoreBottomPanelTabs() {
  const bottomPanelStore = useBottomPanelStore()

  for (const tab of useShortcutsTab()) {
    bottomPanelStore.registerBottomPanelTab(tab)
  }

  if (import.meta.env.DEV && import.meta.env.MODE !== 'test') {
    try {
      const { useExtApiEcsDevTab } =
        await import('@/components/bottomPanel/tabs/extApiEcsDev/useExtApiEcsDevTab')
      bottomPanelStore.registerBottomPanelTab(useExtApiEcsDevTab())
    } catch (error) {
      reportError(error, {
        errorType: 'error_loading_ext_api_ecs_dev_tab',
        surface: 'platform'
      })
    }
  }

  if (__DISTRIBUTION__ === 'cloud') return

  try {
    const { useLogsTerminalTab, useCommandTerminalTab } =
      await import('@/composables/bottomPanelTabs/useTerminalTabs')
    bottomPanelStore.registerBottomPanelTab(useLogsTerminalTab())
    if (isDesktop) {
      bottomPanelStore.registerBottomPanelTab(useCommandTerminalTab())
    }
  } catch (error) {
    reportError(error, {
      errorType: 'error_loading_terminal_tabs',
      surface: 'platform'
    })
  }
}
