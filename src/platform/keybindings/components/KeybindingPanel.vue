<template>
  <div class="keybinding-panel flex min-w-0 flex-col gap-2 overflow-x-hidden">
    <Teleport v-if="isDesktop" defer to="#keybinding-panel-header">
      <SearchInput
        v-model="searchQuery"
        :clear-label="$t('g.clear')"
        :accessible-label="
          $t('g.searchPlaceholder', { subject: $t('g.keybindings') })
        "
        class="max-w-96"
        size="lg"
        autofocus
        :placeholder="
          $t('g.searchPlaceholder', { subject: $t('g.keybindings') })
        "
      />
    </Teleport>
    <SearchInput
      v-else
      v-model="searchQuery"
      :clear-label="$t('g.clear')"
      :accessible-label="
        $t('g.searchPlaceholder', { subject: $t('g.keybindings') })
      "
      class="w-full"
      size="lg"
      autofocus
      :placeholder="$t('g.searchPlaceholder', { subject: $t('g.keybindings') })"
    />

    <Teleport v-if="isDesktop" defer to="#keybinding-panel-actions">
      <div class="flex items-center gap-2">
        <KeybindingPresetToolbar
          :preset-names
          @presets-changed="refreshPresetList"
        />
        <Menu :items="menuEntries" to="#keybinding-panel-actions" align="end">
          <template #trigger>
            <Button
              size="icon-lg"
              data-testid="keybinding-preset-menu"
              icon="icon-[lucide--ellipsis]"
              :aria-label="$t('g.more')"
            />
          </template>
        </Menu>
      </div>
    </Teleport>
    <div v-else class="flex items-center gap-2">
      <KeybindingPresetToolbar
        :preset-names
        class="min-w-0 flex-1"
        @presets-changed="refreshPresetList"
      />
      <Menu :items="menuEntries" align="end">
        <template #trigger>
          <Button
            size="icon-lg"
            data-testid="keybinding-preset-menu"
            icon="icon-[lucide--ellipsis]"
            :aria-label="$t('g.more')"
          />
        </template>
      </Menu>
    </div>

    <ContextMenu :model="rowMenuItems" @close-auto-focus="restoreRowFocus">
      <Table
        data-testid="keybinding-table-container"
        :class="
          cn(
            isCompactLayout &&
              'overflow-visible rounded-none border-0 [&_table]:block',
          )
        "
        @pointerdown.capture="contextMenuTarget = null"
        @contextmenu.capture="contextMenuTarget = null"
      >
        <TableHeader :class="isCompactLayout && 'block'">
          <TableRow :class="isCompactLayout && 'flex border-0 pb-1'">
            <TableSortHead
              v-model:direction="commandSortDirection"
              :class="isCompactLayout && 'w-auto px-2'"
            >
              {{ $t('g.command') }}
            </TableSortHead>
            <TableHead class="w-3/10" :class="isCompactLayout && 'hidden'">
              {{ $t('g.keybinding') }}
            </TableHead>
            <TableHead class="w-4/25" :class="isCompactLayout && 'hidden'">
              {{ $t('g.source') }}
            </TableHead>
            <TableHead class="w-36" :class="isCompactLayout && 'hidden'">
              <span class="sr-only">{{ $t('g.actions') }}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <RovingFocusGroup
          v-model:current-tab-stop-id="currentRowTabStopId"
          as-child
          orientation="vertical"
        >
          <TableBody :class="isCompactLayout && 'block'">
            <KeybindingCommandRows
              v-for="command in visibleCommands"
              :key="command.id"
              :command
              :expanded="expandedCommandIds.has(command.id)"
              :selected="selectedCommandId === command.id"
              @activate="activateRow(command)"
              @row-dblclick="handleRowDblClick(command)"
              @row-contextmenu="handleRowContextMenu($event, command)"
              @edit="editKeybinding(command, $event)"
              @add="addKeybinding(command)"
              @reset="resetKeybinding(command)"
              @remove="handleRemoveKeybindingFromMenu(command)"
              @remove-single="removeSingleKeybinding(command, $event)"
            />
          </TableBody>
        </RovingFocusGroup>
      </Table>
    </ContextMenu>
    <AppPagination
      v-if="filteredCommands.length > commandsPerPageOptions[0]"
      v-model:page="currentPage"
      v-model:items-per-page="commandsPerPage"
      :total="filteredCommands.length"
      :items-per-page-options="commandsPerPageOptions"
    />

    <Button
      :tooltip="$t('g.resetAllKeybindingsTooltip')"
      class="mt-4 w-full"
      variant="destructive-textonly"
      @click="resetAllKeybindings"
    >
      <i class="icon-[lucide--rotate-ccw]" />
      {{ $t('g.resetAll') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import {
  filterByQuery,
  sortByText,
} from '@comfyorg/design-system/lib/table/tableUtils'
import type { TableSortDirection } from '@comfyorg/design-system/lib/table/tableUtils'
import ContextMenu from '@comfyorg/design-system/menu/ContextMenu'
import Menu from '@comfyorg/design-system/menu/Menu'
import SearchInput from '@comfyorg/design-system/search-input/SearchInput'
import Table from '@comfyorg/design-system/table/Table'
import TableBody from '@comfyorg/design-system/table/TableBody'
import TableHead from '@comfyorg/design-system/table/TableHead'
import TableHeader from '@comfyorg/design-system/table/TableHeader'
import TableRow from '@comfyorg/design-system/table/TableRow'
import TableSortHead from '@comfyorg/design-system/table/TableSortHead'
import type { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { cn } from '@comfyorg/tailwind-utils'
import { useMediaQuery } from '@vueuse/core'
import { RovingFocusGroup } from 'reka-ui'
import { computed, onMounted, ref, watch } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { useI18n } from 'vue-i18n'

import AppPagination from '@/components/common/AppPagination.vue'
import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import { useToast } from '@/components/ui/toast/toastStore'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useEditKeybindingDialog } from '@/platform/keybindings/composables/useEditKeybindingDialog'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useKeybindingPresetService } from '@/platform/keybindings/presetService'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'
import { normalizeI18nKey } from '@/utils/formatUtil'

import KeybindingCommandRows from './KeybindingCommandRows.vue'
import KeybindingPresetToolbar from './KeybindingPresetToolbar.vue'

type KeybindingCommand = ComponentProps<typeof KeybindingCommandRows>['command']

const searchQuery = ref('')

const keybindingStore = useKeybindingStore()
const keybindingService = useKeybindingService()
const presetService = useKeybindingPresetService()
const settingStore = useSettingStore()
const commandStore = useCommandStore()
const dialogStore = useDialogStore()
const { t } = useI18n()
const toast = useToast()
const PHONE_LAYOUT_QUERY =
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)'
const isCompactLayout = useMediaQuery(PHONE_LAYOUT_QUERY)
const isDesktop = computed(() => !isCompactLayout.value)

const presetNames = ref<string[]>([])

async function refreshPresetList() {
  presetNames.value = (await presetService.listPresets()) ?? []
}

async function initPresets() {
  await refreshPresetList()
  const currentName = settingStore.get('Comfy.Keybinding.CurrentPreset')
  if (currentName !== 'default') {
    const preset = await presetService.loadPreset(currentName)
    if (preset) {
      keybindingStore.savedPresetData = preset
      keybindingStore.currentPresetName = currentName
    } else {
      await presetService.switchToDefaultPreset()
    }
  }
}

onMounted(() => initPresets())

// "..." menu entries (teleported to header)
async function saveAsNewPreset() {
  await presetService.promptAndSaveNewPreset()
  refreshPresetList()
}

async function handleDeletePreset() {
  await presetService.deletePreset(keybindingStore.currentPresetName)
  refreshPresetList()
}

async function handleImportPreset() {
  await presetService.importPreset()
  refreshPresetList()
}

const showSaveAsNew = computed(
  () =>
    keybindingStore.currentPresetName !== 'default' ||
    keybindingStore.isCurrentPresetModified,
)

const menuEntries = computed<MenuItem[]>(() => [
  ...(showSaveAsNew.value
    ? [
        {
          label: t('g.keybindingPresets.saveAsNewPreset'),
          icon: 'icon-[lucide--save]',
          command: saveAsNewPreset,
        },
      ]
    : []),
  {
    label: t('g.keybindingPresets.resetToDefault'),
    icon: 'icon-[lucide--rotate-cw]',
    command: () =>
      presetService.switchPreset('default').then(() => refreshPresetList()),
  },
  {
    label: t('g.keybindingPresets.deletePreset'),
    icon: 'icon-[lucide--trash-2]',
    disabled: keybindingStore.currentPresetName === 'default',
    command: handleDeletePreset,
  },
  {
    label: t('g.keybindingPresets.importPreset'),
    icon: 'icon-[lucide--file-input]',
    command: handleImportPreset,
  },
  {
    label: t('g.keybindingPresets.exportPreset'),
    icon: 'icon-[lucide--file-output]',
    command: () => presetService.exportPreset(),
  },
])

function commandLabel(commandId: string) {
  return t(
    `commands.${normalizeI18nKey(commandId)}.label`,
    commandStore.getCommand(commandId)?.label ?? commandId,
  )
}

const commandsData = computed<KeybindingCommand[]>(() => {
  return Object.values(commandStore.commands).map((command) => {
    const keybindings = keybindingStore.getKeybindingsByCommandId(command.id)
    return {
      expandable: keybindings.length >= 2,
      id: command.id,
      isModified: keybindingStore.isCommandKeybindingModified(command.id),
      keybindings,
      label: commandLabel(command.id),
      rowId: `keybinding-row-${command.id}`,
      source: command.source,
    }
  })
})

const commandSortDirection = ref<TableSortDirection | null>(null)
const currentPage = ref(1)
const commandsPerPage = ref(50)
const commandsPerPageOptions = [25, 50, 100]
const filteredCommands = computed(() => {
  const filtered = filterByQuery(
    commandsData.value,
    searchQuery.value,
    (command) => [command.id, command.label],
  )
  return sortByText(
    filtered,
    commandSortDirection.value,
    (command) => command.label,
  )
})
const visibleCommands = computed(() => {
  const start = (currentPage.value - 1) * commandsPerPage.value
  return filteredCommands.value.slice(start, start + commandsPerPage.value)
})

watch(commandSortDirection, () => {
  currentPage.value = 1
})

const focusedRowTabStopId = ref<string | null>(null)
const currentRowTabStopId = computed({
  get: () => {
    const rowIds = visibleCommands.value.map((command) => command.rowId)
    const focused = focusedRowTabStopId.value
    return focused && rowIds.includes(focused) ? focused : (rowIds[0] ?? null)
  },
  set: (rowId: string | null) => {
    focusedRowTabStopId.value = rowId
  },
})

const expandedCommandIds = ref<Set<string>>(new Set())

function toggleExpanded(commandId: string) {
  if (expandedCommandIds.value.has(commandId)) {
    expandedCommandIds.value.delete(commandId)
  } else {
    expandedCommandIds.value.add(commandId)
  }
}

watch(searchQuery, () => {
  currentPage.value = 1
  expandedCommandIds.value.clear()
})

const selectedCommandId = ref<string | null>(null)
const editKeybindingDialog = useEditKeybindingDialog()

const contextMenuTarget = ref<KeybindingCommand | null>(null)
let rowMenuOrigin: HTMLElement | null = null
const rowMenuItems = computed<MenuItem[]>(() => {
  const target = contextMenuTarget.value
  if (!target) return []
  const hasBindings = target.keybindings.length > 0
  return [
    {
      label: t('g.changeKeybinding'),
      icon: 'icon-[lucide--pencil]',
      disabled: !hasBindings,
      command: () => changeKeybinding(target),
    },
    {
      label: t('g.addNewKeybinding'),
      icon: 'icon-[lucide--plus]',
      command: () => addKeybinding(target),
    },
    { separator: true },
    {
      label: t('g.resetToDefault'),
      icon: 'icon-[lucide--rotate-ccw]',
      disabled: !target.isModified,
      command: () => resetKeybinding(target),
    },
    {
      label: t('g.removeKeybinding'),
      icon: 'icon-[lucide--trash-2]',
      disabled: !hasBindings,
      command: () => handleRemoveKeybindingFromMenu(target),
    },
  ]
})

function editKeybinding(command: KeybindingCommand, binding: KeybindingImpl) {
  editKeybindingDialog.show({
    commandId: command.id,
    commandLabel: command.label,
    currentCombo: binding.combo,
    mode: 'edit',
    existingBinding: binding,
  })
}

function addKeybinding(command: KeybindingCommand) {
  editKeybindingDialog.show({
    commandId: command.id,
    commandLabel: command.label,
    currentCombo: null,
    mode: 'add',
  })
}

function activateRow(command: KeybindingCommand) {
  selectedCommandId.value = command.id
  if (command.expandable || expandedCommandIds.value.has(command.id)) {
    toggleExpanded(command.id)
  }
}

function handleRowDblClick(command: KeybindingCommand) {
  if (command.keybindings.length === 0) {
    addKeybinding(command)
  } else if (command.keybindings.length === 1) {
    editKeybinding(command, command.keybindings[0])
  }
}

function handleRowContextMenu(event: Event, command: KeybindingCommand) {
  selectedCommandId.value = command.id
  contextMenuTarget.value = command
  rowMenuOrigin =
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null
}

function restoreRowFocus(event: Event) {
  event.preventDefault()
  const focused = document.activeElement
  if (focused === document.body || focused?.closest('[role="menu"]')) {
    rowMenuOrigin?.focus()
  }
  rowMenuOrigin = null
}

async function removeSingleKeybinding(
  command: KeybindingCommand,
  index: number,
) {
  const binding = command.keybindings[index]
  if (binding) {
    keybindingStore.unsetKeybinding(binding)
    if (command.keybindings.length <= 2) {
      expandedCommandIds.value.delete(command.id)
    }
    await keybindingService.persistUserKeybindings()
  }
}

function handleRemoveAllKeybindings(command: KeybindingCommand) {
  const dialog = showConfirmDialog({
    headerProps: { title: t('g.removeAllKeybindingsTitle') },
    props: { promptText: t('g.removeAllKeybindingsMessage') },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('g.removeAll'),
      confirmVariant: 'destructive',
      onCancel: () => dialogStore.closeDialog(dialog),
      onConfirm: async () => {
        keybindingStore.removeAllKeybindingsForCommand(command.id)
        try {
          await keybindingService.persistUserKeybindings()
        } finally {
          dialogStore.closeDialog(dialog)
        }
      },
    },
  })
}

function handleRemoveKeybindingFromMenu(command: KeybindingCommand) {
  if (command.expandable) {
    handleRemoveAllKeybindings(command)
  } else {
    removeSingleKeybinding(command, 0)
  }
}

function changeKeybinding(command: KeybindingCommand) {
  if (command.keybindings.length === 1) {
    editKeybinding(command, command.keybindings[0])
  } else {
    expandedCommandIds.value.add(command.id)
  }
}

async function resetKeybinding(command: KeybindingCommand) {
  const reset = keybindingStore.resetKeybindingForCommand(command.id)
  if (!reset.ok) {
    toast.error(
      t('g.keybindingResetConflict', {
        key: reset.conflict.incoming.combo.toString(),
        command: commandLabel(reset.conflict.existing.commandId),
      }),
    )
    return
  }
  if (reset.changed) {
    expandedCommandIds.value.delete(command.id)
    await keybindingService.persistUserKeybindings()
  } else {
    console.warn(
      `No changes made when resetting keybinding for command: ${command.id}`,
    )
  }
}

function resetAllKeybindings() {
  const dialog = showConfirmDialog({
    headerProps: {
      title: t('g.resetAllKeybindingsTitle'),
    },
    props: {
      promptText: t('g.resetAllKeybindingsMessage'),
    },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('g.resetAll'),
      confirmVariant: 'destructive',
      onCancel: () => {
        dialogStore.closeDialog(dialog)
      },
      onConfirm: async () => {
        keybindingStore.resetAllKeybindings()
        try {
          await keybindingService.persistUserKeybindings()
        } finally {
          dialogStore.closeDialog(dialog)
        }
        toast.info(t('g.info'), {
          description: t('g.allKeybindingsReset'),
          duration: 3000,
        })
      },
    },
  })
}
</script>
