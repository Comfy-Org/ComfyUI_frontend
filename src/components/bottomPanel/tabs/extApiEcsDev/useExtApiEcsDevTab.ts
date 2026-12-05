import { markRaw } from 'vue'

import type { BottomPanelExtension } from '@/types/extensionTypes'

import ExtApiEcsDevPanel from './ExtApiEcsDevPanel.vue'

export function useExtApiEcsDevTab(): BottomPanelExtension {
  return {
    id: 'ext-api-ecs-dev',
    title: 'ECS API Lab',
    component: markRaw(ExtApiEcsDevPanel),
    type: 'vue'
  }
}
