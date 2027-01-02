import { safeLocalStorage } from '@/base/storage/safeStorage'

const AGENT_PANEL_STORE_OPEN_KEY = 'Comfy.AgentPanel.open'

export function getAgentPanelOpen(): boolean {
  return safeLocalStorage.getItem(AGENT_PANEL_STORE_OPEN_KEY) === 'true'
}
