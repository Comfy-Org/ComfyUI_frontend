import { safeLocalStorage } from '@/base/storage/safeStorage'

export function getAgentPanelOpen(): boolean {
  return safeLocalStorage.getItem('Comfy.AgentPanel.open') === 'true'
}
