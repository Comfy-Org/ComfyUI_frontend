<template>
  <Tabs
    v-model="bottomPanelStore.activeBottomPanelTabId"
    :class="
      cn(
        'h-full gap-0',
        isPhoneLayout &&
          'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
      )
    "
  >
    <TabsList variant="panel" class="w-full shrink-0">
      <div class="flex w-full justify-between">
        <div class="tabs-container flex min-w-0 flex-1 gap-1 overflow-x-auto">
          <TabsTrigger
            v-for="tab in bottomPanelStore.bottomPanelTabs"
            :key="tab.id"
            :value="tab.id"
            variant="panel"
            :class="
              cn(
                'shrink-0',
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
        <div class="flex shrink-0 items-center gap-2">
          <Button
            v-if="isShortcutsTabActive"
            variant="muted-textonly"
            size="sm"
            :aria-label="t('shortcuts.manageShortcuts')"
            @click="openKeybindingSettings"
          >
            <i class="icon-[lucide--settings]" />
            <span :class="isPhoneLayout && 'hidden'">{{
              $t('shortcuts.manageShortcuts')
            }}</span>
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
import Button from '@comfyorg/design-system/button/Button'
import Tabs from '@comfyorg/design-system/tabs/Tabs'
import TabsContent from '@comfyorg/design-system/tabs/TabsContent'
import TabsList from '@comfyorg/design-system/tabs/TabsList'
import TabsTrigger from '@comfyorg/design-system/tabs/TabsTrigger'
import { cn } from '@comfyorg/tailwind-utils'
import { useMediaQuery } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ExtensionSlot from '@/components/common/ExtensionSlot.vue'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import type { BottomPanelExtension } from '@/types/extensionTypes'

const bottomPanelStore = useBottomPanelStore()
const settingsDialog = useSettingsDialog()
const { t } = useI18n()
const isPhoneLayout = useMediaQuery(
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)',
)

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
