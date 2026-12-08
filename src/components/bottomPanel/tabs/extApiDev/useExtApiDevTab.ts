import { markRaw } from 'vue'

import type { BottomPanelExtension } from '@/types/extensionTypes'

import ExtApiDevPanel from './ExtApiDevPanel.vue'

export function useExtApiDevTab(): BottomPanelExtension {
  return {
    id: 'ext-api-dev',
    title: 'Ext API Lab',
    component: markRaw(ExtApiDevPanel),
    type: 'vue'
  }
}
