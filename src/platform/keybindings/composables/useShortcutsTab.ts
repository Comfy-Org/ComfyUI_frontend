import { markRaw } from 'vue'
import { useI18n } from 'vue-i18n'

import EssentialsPanel from '@/platform/keybindings/components/shortcuts/EssentialsPanel.vue'
import ViewControlsPanel from '@/platform/keybindings/components/shortcuts/ViewControlsPanel.vue'
import type { BottomPanelExtension } from '@/types/extensionTypes'

export const useShortcutsTab = (): BottomPanelExtension[] => {
  const { t } = useI18n()
  return [
    {
      id: 'shortcuts-essentials',
      title: t('shortcuts.essentials'),
      titleKey: 'shortcuts.essentials',
      component: markRaw(EssentialsPanel),
      type: 'vue',
      targetPanel: 'shortcuts',
    },
    {
      id: 'shortcuts-view-controls',
      title: t('shortcuts.viewControls'),
      titleKey: 'shortcuts.viewControls',
      component: markRaw(ViewControlsPanel),
      type: 'vue',
      targetPanel: 'shortcuts',
    },
  ]
}
