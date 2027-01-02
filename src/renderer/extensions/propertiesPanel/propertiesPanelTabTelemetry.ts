import { useTelemetry } from '@comfyorg/telemetry'

import type { PropertiesPanelTab } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'

const TAB_OPENED_BUTTON_IDS: Partial<Record<PropertiesPanelTab, string>> = {
  settings: 'right_side_panel_settings_tab_opened',
  info: 'right_side_panel_info_tab_opened',
}

/**
 * Fires a `trackUiButtonClicked` event when the properties panel switches to
 * a tab tracked in {@link TAB_OPENED_BUTTON_IDS}. No-op for any other tab.
 */
export function trackPropertiesPanelTabOpened(tab: PropertiesPanelTab): void {
  const buttonId = TAB_OPENED_BUTTON_IDS[tab]
  if (!buttonId) return

  useTelemetry()?.trackUiButtonClicked({
    button_id: buttonId,
    element_group: 'right_side_panel',
  })
}
