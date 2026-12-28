<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioGroup from '@comfyorg/design-system/menu/MenuRadioGroup'
import { cn } from '@comfyorg/tailwind-utils'
import { useFullscreen, usePointerSwipe } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import CurrentUserButton from '@/platform/account/components/CurrentUserButton.vue'
import AssetsSidebarTab from '@/platform/assets/components/sidebar/AssetsSidebarTab.vue'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { APP_MODE_FEEDBACK_FORM_URL } from '@/platform/surveys/appModeFeedback'
import { useThemeService } from '@/platform/theme/themeService'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useErrorOverlayState } from '@/platform/workflowErrors/overlay/useErrorOverlayState'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import LinearControls from '@/renderer/extensions/linearMode/LinearControls.vue'
import LinearPreview from '@/renderer/extensions/linearMode/LinearPreview.vue'
import MobileError from '@/renderer/extensions/linearMode/MobileError.vue'
import { isSeparatorVisible, useMenuItemStore } from '@/stores/menuItemStore'

const tabs = [
  ['linearMode.mobileControls', 'icon-[lucide--play]', 'control'],
  ['nodeHelpPage.outputs', 'icon-[comfy--image-ai-edit]', 'preview'],
  ['sideToolbar.assets', 'icon-[lucide--images]', 'output'],
]

const canvasStore = useCanvasStore()
const themeService = useThemeService()
const themeStore = useThemeStore()
const { isLoggedIn } = useCurrentUser()
const { isVisible: isErrorOverlayVisible } = useErrorOverlayState()
const { t } = useI18n()
const { commandIdToMenuItem } = useMenuItemStore()
const queueStore = useQueueStore()
const workflowService = useWorkflowService()
const workflowStore = useWorkflowStore()
const { toggle: toggleFullscreen } = useFullscreen(undefined, {
  autoExit: true,
})

const activeIndex = ref(1)
const sliderPaneRef = useTemplateRef('sliderPaneRef')
const sliderWidth = computed(() => sliderPaneRef.value?.offsetWidth)

const { distanceX, isSwiping } = usePointerSwipe(sliderPaneRef, {
  disableTextSelect: true,
  onSwipeEnd() {
    if (
      !sliderWidth.value ||
      Math.abs(distanceX.value) / sliderWidth.value < 0.4
    )
      return
    if (distanceX.value < 0)
      activeIndex.value = Math.max(activeIndex.value - 1, 0)
    else activeIndex.value = Math.min(activeIndex.value + 1, tabs.length - 1)
  },
})

const translate = computed(() => {
  const slideOffset =
    isSwiping.value && sliderWidth.value
      ? distanceX.value / sliderWidth.value
      : 0
  const totalOffset = slideOffset + activeIndex.value
  return `${totalOffset * -100}vw`
})

function onClick(index: number) {
  if (Math.abs(distanceX.value) > 30) return
  activeIndex.value = index
}

function isAppWorkflow(workflow: ComfyWorkflow): boolean {
  return workflow.suffix === 'app.json'
}

const workflowOptions = computed(() => {
  const apps = workflowStore.persistedWorkflows
    .filter(isAppWorkflow)
    .sort((a, b) => a.filename.localeCompare(b.filename))
  const active = workflowStore.activeWorkflow
  const workflows =
    active && !apps.some((workflow) => workflow.path === active.path)
      ? [active, ...apps]
      : apps
  return workflows.map((workflow) => ({
    value: workflow.path,
    label: workflow.filename,
    icon:
      isAppWorkflow(workflow) || workflow.activeState?.extra?.linearMode
        ? 'icon-[lucide--panels-top-left]'
        : undefined,
  }))
})
const activeWorkflowPath = computed({
  get: () => workflowStore.activeWorkflow?.path ?? '',
  set: (path: string) => {
    const workflow = workflowStore.getWorkflowByPath(path)
    if (workflow)
      void workflowService.openWorkflow(workflow, { initiator: 'user' })
  },
})

const fileMenuItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = [
    commandIdToMenuItem('Comfy.RenameWorkflow'),
    commandIdToMenuItem('Comfy.DuplicateWorkflow'),
    { separator: true },
    commandIdToMenuItem('Comfy.SaveWorkflow'),
    commandIdToMenuItem('Comfy.SaveWorkflowAs'),
    { separator: true },
    commandIdToMenuItem('Comfy.ExportWorkflow'),
    commandIdToMenuItem('Comfy.ExportWorkflowAPI'),
  ]
  for (const item of items) {
    if (item.separator) {
      item.visible = () =>
        !useProjectsStore().available || isSeparatorVisible(items, item)
    }
  }
  return items
})

const menuEntries = computed<MenuItem[]>(() => [
  {
    ...commandIdToMenuItem('Comfy.BrowseTemplates'),
    label: t('sideToolbar.templates'),
    icon: 'icon-[comfy--template]',
  },
  { separator: true },
  {
    label: t('icon.file'),
    items: fileMenuItems.value,
  },
  {
    label: t('g.edit'),
    items: [
      commandIdToMenuItem('Comfy.Undo'),
      commandIdToMenuItem('Comfy.Redo'),
      { separator: true },
      commandIdToMenuItem('Comfy.RefreshNodeDefinitions'),
      commandIdToMenuItem('Comfy.Memory.UnloadModels'),
      commandIdToMenuItem('Comfy.Memory.UnloadModelsAndExecutionCache'),
    ],
  },
  {
    label: t('linearMode.enterNodeGraph'),
    icon: 'icon-[comfy--workflow]',
    badge: t('contextMenu.new'),
    command: () => (canvasStore.linearMode = false),
  },
  { separator: true },
  {
    label: t('menu.theme'),
    items: themeStore.presets.map((palette) => ({
      label: palette.name,
      icon:
        themeStore.activePresetId === palette.id ? 'icon-[lucide--check]' : '',
      command: () => themeService.setActiveTheme(palette.id),
    })),
  },
  { separator: true },
  {
    ...commandIdToMenuItem('Comfy.ShowSettingsDialog'),
    label: t('menu.settings'),
  },
  {
    label: t('linearMode.giveFeedback'),
    icon: 'icon-[lucide--megaphone] size-4',
    command: () =>
      window.open(APP_MODE_FEEDBACK_FORM_URL, '_blank', 'noopener,noreferrer'),
  },
  {
    label: t('menu.fullscreen'),
    icon: 'icon-[lucide--fullscreen]',
    command: toggleFullscreen,
  },
])
</script>
<template>
  <section
    class="absolute flex size-full flex-col bg-secondary"
    data-testid="linear-mobile"
  >
    <header
      class="flex h-16 w-full items-center gap-3 border-b border-border/50 bg-background px-4 py-3"
    >
      <Menu :items="menuEntries" :label="$t('linearMode.appModeToolbar.apps')">
        <template #trigger>
          <Button
            size="icon"
            icon="icon-[lucide--menu]"
            :aria-label="$t('g.more')"
          />
        </template>
      </Menu>
      <Menu>
        <template #trigger>
          <Button
            variant="secondary"
            class="min-w-0 flex-1"
            data-testid="linear-mobile-workflows"
            icon="icon-[lucide--panels-top-left]"
          >
            <span
              class="min-w-0 flex-1 truncate"
              v-text="workflowStore.activeWorkflow?.filename"
            />
            <i class="icon-[lucide--chevron-down]" aria-hidden="true" />
          </Button>
        </template>
        <MenuRadioGroup
          v-model="activeWorkflowPath"
          :options="workflowOptions"
        />
      </Menu>
      <CurrentUserButton v-if="isLoggedIn" :show-arrow="false" />
    </header>
    <div class="size-full rounded-b-4xl contain-content">
      <div
        :class="
          cn('relative size-full', !isSwiping && 'transition-[translate]')
        "
        :style="{ translate }"
      >
        <div
          id="mobile-app-control-panel"
          class="absolute h-full w-screen overflow-y-auto contain-size"
          role="tabpanel"
          :aria-hidden="activeIndex !== 0"
          aria-labelledby="mobile-app-control-tab"
          :inert="activeIndex !== 0"
        >
          <LinearControls mobile @navigate-outputs="activeIndex = 1" />
        </div>
        <div
          id="mobile-app-preview-panel"
          class="absolute top-0 left-[100vw] flex h-full w-screen flex-col bg-background"
          role="tabpanel"
          :aria-hidden="activeIndex !== 1"
          aria-labelledby="mobile-app-preview-tab"
          :inert="activeIndex !== 1"
        >
          <MobileError
            v-if="isErrorOverlayVisible"
            @navigate-controls="activeIndex = 0"
          />
          <LinearPreview v-else mobile @navigate-controls="activeIndex = 0" />
        </div>
        <AssetsSidebarTab
          id="mobile-app-output-panel"
          class="absolute top-0 left-[200vw] h-full w-screen bg-background"
          role="tabpanel"
          :aria-hidden="activeIndex !== 2"
          aria-labelledby="mobile-app-output-tab"
          :inert="activeIndex !== 2"
          :closable="false"
        />
      </div>
    </div>
    <div
      ref="sliderPaneRef"
      class="flex h-22 w-full items-center justify-around gap-4 bg-secondary p-4"
      role="tablist"
    >
      <Button
        v-for="([label, icon, id], index) in tabs"
        :id="`mobile-app-${id}-tab`"
        :key="label"
        :variant="index === activeIndex ? 'secondary' : 'muted-textonly'"
        class="h-14 grow flex-col"
        role="tab"
        :aria-selected="index === activeIndex"
        :aria-controls="`mobile-app-${id}-panel`"
        @click="onClick(index)"
      >
        <div class="relative size-4">
          <i :class="icon" />
          <div
            v-if="index === 1 && isErrorOverlayVisible"
            class="absolute -top-1 -right-1 size-2 rounded-full bg-destructive"
          />
          <div
            v-else-if="
              index === 1 &&
              (queueStore.runningTasks.length > 0 ||
                queueStore.pendingTasks.length > 0)
            "
            class="absolute -top-1 -right-1 size-2 animate-pulse rounded-full bg-primary"
          />
        </div>
        {{ t(label) }}
      </Button>
    </div>
  </section>
</template>
