import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import type { ActionbarDockState } from '@comfyorg/telemetry/types'

export function getActionbarDockState(): ActionbarDockState {
  return safeLocalStorage.getItem('Comfy.MenuPosition.Docked') === 'false'
    ? 'floating'
    : 'docked'
}
