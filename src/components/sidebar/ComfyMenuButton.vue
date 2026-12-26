<template>
  <Menu
    :items="translatedItems"
    mobile-sheet
    :mobile-sheet-close-label="t('g.close')"
    mobile-sheet-left-offset="var(--sidebar-default-connected-width)"
    :mobile-sheet-side="sidebarLocation"
    class="comfy-command-menu"
    @activate="onMenuItemActivate"
  >
    <template #trigger="{ open }">
      <Button
        variant="textonly"
        size="unset"
        :tooltip="t('sideToolbar.labels.menu')"
        :tooltip-side
        data-testid="comfy-menu-button"
        type="button"
        :aria-label="t('sideToolbar.labels.menu')"
        :class="
          cn(
            'flex h-(--sidebar-item-height) w-(--sidebar-width) shrink-0 flex-col rounded-none p-2 focus-visible:ring-inset',
            open && 'bg-muted hover:bg-muted',
          )
        "
        @click="onLogoMenuClick"
      >
        <ComfyLogo
          alt="ComfyUI Logo"
          class="comfyui-logo size-4.5"
          mode="fill"
        />
      </Button>
    </template>
  </Menu>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import ComfyLogo from '@comfyorg/design-system/icon/ComfyLogo'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { SettingPanelType } from '@comfyorg/settings-core/types'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { snakeCase } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useManagerDialog } from '@/platform/customNodes/manager/composables/dialogs/useManagerDialog'
import { ManagerTab } from '@/platform/customNodes/manager/types/comfyManagerTypes'
import { backHomeAction } from '@/platform/distribution/backHome'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useThemeService } from '@/platform/theme/themeService'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { useMenuItemStore } from '@/stores/menuItemStore'
import type { AppMenuItem } from '@/stores/menuItemStore'
import { normalizeI18nKey } from '@/utils/formatUtil'

const { tooltipSide = 'right' } = defineProps<{
  tooltipSide?: 'right' | 'bottom'
}>()

const { t } = useI18n()
const menuItemStore = useMenuItemStore()
const commandStore = useCommandStore()
const themeStore = useThemeStore()
const themeService = useThemeService()
const settingsDialog = useSettingsDialog()
const settingStore = useSettingStore()

const nodes2Enabled = computed(
  () => settingStore.get('Comfy.VueNodes.Enabled') ?? false,
)

const sidebarLocation = computed(() =>
  settingStore.get('Comfy.Sidebar.Location'),
)

const telemetry = useTelemetry()

function onLogoMenuClick() {
  telemetry?.trackUiButtonClicked({
    button_id: 'sidebar_comfy_menu_opened',
    element_group: 'sidebar',
  })
}

const EXTRA_ITEM_BUTTON_IDS: Partial<Record<string, string>> = {
  'back-home': 'comfy_menu_back_home_clicked',
  'browse-templates': 'comfy_menu_browse_templates_clicked',
  'manage-extensions': 'comfy_menu_manage_extensions_clicked',
}

function commandButtonId(commandId: string) {
  if (commandStore.getCommand(commandId)?.source !== 'System')
    return 'comfy_menu_extension_command_clicked'
  return `comfy_menu_${snakeCase(commandId)}_clicked`
}

function menuItemButtonId(item: AppMenuItem) {
  if ('commandId' in item) return commandButtonId(item.commandId)
  if (item.key?.startsWith('theme-')) return 'comfy_menu_theme_clicked'
  return item.key ? EXTRA_ITEM_BUTTON_IDS[item.key] : undefined
}

function onMenuItemActivate(item: AppMenuItem) {
  const buttonId = menuItemButtonId(item)
  if (!buttonId) return
  telemetry?.trackUiButtonClicked({
    button_id: buttonId,
    element_group: 'comfy_menu',
  })
}

const translateMenuItem = (item: AppMenuItem): AppMenuItem => {
  const label = typeof item.label === 'function' ? item.label() : item.label
  const translatedLabel = label
    ? t(`menuLabels.${normalizeI18nKey(label)}`, label)
    : undefined

  return item.items
    ? {
        ...item,
        label: translatedLabel,
        items: item.items.map(translateMenuItem),
      }
    : { ...item, label: translatedLabel }
}

const showSettings = (defaultPanel?: SettingPanelType) => {
  settingsDialog.show(defaultPanel)
}

const showManageExtensions = async () => {
  await useManagerDialog().openManager({
    initialTab: ManagerTab.All,
    showToastOnLegacyError: false,
  })
}

const themeMenuItems = computed(() => {
  return themeStore.presets.map<MenuItem>((palette) => ({
    key: `theme-${palette.id}`,
    label: palette.name,
    checked: () => themeStore.activePresetId === palette.id,
    command: async () => {
      await themeService.setActiveTheme(palette.id)
    },
  }))
})

const extraMenuItems = computed<MenuItem[]>(() => [
  { separator: true },
  {
    key: 'theme',
    label: t('menu.theme'),
    items: themeMenuItems.value,
  },
  {
    key: 'nodes-2.0-toggle',
    label: 'Nodes 2.0',
    checked: nodes2Enabled.value,
    presentation: 'switch',
    class: 'select-none',
    command: () => onNodes2ToggleChange(!nodes2Enabled.value),
  },
  { separator: true },
  {
    key: 'browse-templates',
    label: t('menuLabels.Browse Templates'),
    icon: 'icon-[comfy--template]',
    command: () => useWorkflowTemplateSelectorDialog().show('menu'),
  },
  {
    key: 'settings',
    label: t('g.settings'),
    icon: 'icon-[lucide--settings]',
    command: () => {
      telemetry?.trackUiButtonClicked({
        button_id: 'sidebar_settings_menu_opened',
        element_group: 'sidebar',
      })
      showSettings()
    },
  },
  {
    key: 'manage-extensions',
    label: t('menu.manageExtensions'),
    icon: 'icon-[comfy--extensions-blocks]',
    command: showManageExtensions,
  },
])

const menuSeparator: MenuItem = { separator: true }

const goBackHome = backHomeAction()

const backHomeItems = computed<MenuItem[]>(() =>
  goBackHome
    ? [
        {
          key: 'back-home',
          label: t('menu.backHome'),
          icon: 'icon-[lucide--house]',
          badge: t('g.new'),
          command: goBackHome,
        },
        menuSeparator,
      ]
    : [],
)

const translatedItems = computed<AppMenuItem[]>(() => {
  const items = menuItemStore.menuItems.map(translateMenuItem)
  let helpIndex = items.findIndex((item) => item.key === 'Help')
  let helpItem: MenuItem | undefined

  if (helpIndex !== -1) {
    items[helpIndex].icon = 'mdi mdi-help-circle-outline'
    const isLastItem = helpIndex !== items.length - 1
    helpItem = items.splice(
      helpIndex,
      1,
      ...(isLastItem ? [menuSeparator] : []),
    )[0]
  }
  helpIndex = items.length

  items.splice(
    helpIndex,
    0,
    ...extraMenuItems.value,
    ...(helpItem ? [menuSeparator, helpItem] : []),
  )

  return [...backHomeItems.value, ...items]
})

const onNodes2ToggleChange = (value: boolean) => {
  settingStore.setInBackground('Comfy.VueNodes.Enabled', value)
  telemetry?.trackUiButtonClicked({
    button_id: `menu_nodes_2.0_toggle_${value ? 'enabled' : 'disabled'}`,
    element_group: 'sidebar',
  })
}
</script>
