<template>
  <Tabs v-model="bottomPanelStore.activeBottomPanelTabId" class="h-full gap-0">
    <TabsList variant="panel" class="w-full shrink-0">
      <div class="flex w-full justify-between">
        <div class="tabs-container">
          <TabsTrigger
            v-for="tab in bottomPanelStore.bottomPanelTabs"
            :key="tab.id"
            :value="tab.id"
            variant="panel"
            :class="
              cn(
                bottomPanelStore.bottomPanelTabs.length === 1 &&
                  'pointer-events-none data-[state=active]:bg-transparent data-[state=active]:text-muted-foreground',
              )
            "
          >
            <span class="font-normal">
              {{ getTabDisplayTitle(tab) }}
            </span>
          </TabsTrigger>
        </div>
        <div class="flex items-center gap-2">
          <Button
            v-if="isShortcutsTabActive"
            variant="muted-textonly"
            size="sm"
            @click="openKeybindingSettings"
          >
            <i class="icon-[lucide--settings]" />
            {{ $t('shortcuts.manageShortcuts') }}
          </Button>
          <Button
            class="justify-self-end"
            variant="muted-textonly"
            size="sm"
            :aria-label="t('g.close')"
            @click="closeBottomPanel"
          >
            <i class="icon-[lucide--x]" />
          </Button>
        </div>
      </div>
    </TabsList>
    <template v-if="bottomPanelStore.bottomPanelVisible">
      <TabsContent
        v-for="tab in bottomPanelStore.bottomPanelTabs"
        :key="tab.id"
        :value="tab.id"
        class="h-0 grow"
      >
        <ExtensionSlot :extension="tab" />
      </TabsContent>
    </template>
  </Tabs>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ExtensionSlot from '@/components/common/ExtensionSlot.vue'
import Button from '@comfyorg/design-system/button/Button'
import Tabs from '@comfyorg/design-system/tabs/Tabs'
import TabsContent from '@comfyorg/design-system/tabs/TabsContent'
import TabsList from '@comfyorg/design-system/tabs/TabsList'
import TabsTrigger from '@comfyorg/design-system/tabs/TabsTrigger'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import type { BottomPanelExtension } from '@/types/extensionTypes'
import { cn } from '@comfyorg/tailwind-utils'

const bottomPanelStore = useBottomPanelStore()
const settingsDialog = useSettingsDialog()
const { t } = useI18n()

const isShortcutsTabActive = computed(() => {
  const activeTabId = bottomPanelStore.activeBottomPanelTabId
  return (
    activeTabId === 'shortcuts-essentials' ||
    activeTabId === 'shortcuts-view-controls'
  )
})

const shouldCapitalizeTab = (tabId: string): boolean => {
  return tabId !== 'shortcuts-essentials' && tabId !== 'shortcuts-view-controls'
}

const getTabDisplayTitle = (tab: BottomPanelExtension): string => {
  const title = tab.titleKey ? t(tab.titleKey) : tab.title || ''
  return shouldCapitalizeTab(tab.id) ? title.toUpperCase() : title
}

const openKeybindingSettings = async () => {
  settingsDialog.show('keybinding')
}

const closeBottomPanel = () => {
  bottomPanelStore.activePanel = null
}
</script>
