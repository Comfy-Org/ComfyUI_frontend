<template>
  <RovingFocusItem as-child :tab-stop-id="command.rowId">
    <TableRow
      :id="command.rowId"
      :data-state="selected ? 'selected' : undefined"
      :aria-expanded="command.expandable ? expanded : undefined"
      :class="rowClass"
      @click="emit('activate')"
      @dblclick="emit('rowDblclick')"
      @contextmenu="emit('rowContextmenu', $event)"
      @keydown.context-menu.self.prevent="dispatchKeyboardContextMenu"
      @keydown.enter.self.prevent="emit('activate')"
      @keydown.shift.f10.self.prevent="dispatchKeyboardContextMenu"
      @keydown.space.self.prevent="emit('activate')"
    >
      <TableCell :class="labelCellClass">
        <div :class="labelClass" :title="command.id">
          <i
            v-if="command.expandable"
            :class="
              cn(
                'icon-[lucide--chevron-right] text-muted-foreground transition-transform',
                expanded && 'rotate-90',
              )
            "
          />
          <Tooltip
            v-if="
              command.keybindings.some(
                (binding) => binding.combo.isBrowserReserved,
              )
            "
          >
            <TooltipTrigger as-child>
              <i class="icon-[lucide--triangle-alert] text-warning" />
            </TooltipTrigger>
            <TooltipContent>{{
              $t('g.browserReservedKeybindingTooltip')
            }}</TooltipContent>
          </Tooltip>
          {{ command.label }}
        </div>
      </TableCell>
      <TableCell :class="keybindingsCellClass">
        <KeybindingList
          :keybindings="command.keybindings"
          :is-modified="command.isModified"
        />
      </TableCell>
      <TableCell :class="sourceCellClass">
        <span class="block truncate" :title="command.source">{{
          command.source || '-'
        }}</span>
      </TableCell>
      <TableCell :class="actionsCellClass">
        <div class="flex justify-end" @click.stop @dblclick.stop>
          <Button
            v-if="command.keybindings.length === 1"
            :tooltip="$t('g.edit')"
            variant="textonly"
            size="icon"
            :class="actionButtonClass"
            :aria-label="$t('g.edit')"
            @click="emit('edit', command.keybindings[0])"
          >
            <i class="icon-[lucide--pencil]" />
          </Button>
          <Button
            :tooltip="$t('g.addNewKeybinding')"
            variant="textonly"
            size="icon"
            :class="actionButtonClass"
            :aria-label="$t('g.addNewKeybinding')"
            @click="emit('add')"
          >
            <i class="icon-[lucide--plus]" />
          </Button>
          <Button
            :tooltip="$t('g.reset')"
            variant="textonly"
            size="icon"
            :class="actionButtonClass"
            :aria-label="$t('g.reset')"
            :disabled="!command.isModified"
            @click="emit('reset')"
          >
            <i class="icon-[lucide--rotate-ccw]" />
          </Button>
          <Button
            :tooltip="$t('g.delete')"
            variant="textonly"
            size="icon"
            :class="actionButtonClass"
            :aria-label="$t('g.delete')"
            :disabled="command.keybindings.length === 0"
            @click="emit('remove')"
          >
            <i class="icon-[lucide--trash-2]" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  </RovingFocusItem>
  <TableRow v-if="expanded" :class="expandedRowClass">
    <TableCell colspan="4" :class="expandedCellClass">
      <div
        :class="expandedContentClass"
        data-testid="keybinding-expansion-content"
      >
        <div
          v-for="(binding, index) in command.keybindings"
          :key="binding.combo.serialize()"
          data-testid="keybinding-expansion-binding"
          :class="bindingRowClass"
        >
          <div :class="bindingInfoClass">
            <span class="text-muted-foreground">{{ command.label }}</span>
            <KeyComboDisplay
              :key-combo="binding.combo"
              :is-modified="command.isModified"
            />
          </div>
          <div class="flex">
            <Button
              :tooltip="$t('g.edit')"
              variant="textonly"
              size="icon"
              :class="actionButtonClass"
              :aria-label="$t('g.edit')"
              @click="emit('edit', binding)"
            >
              <i class="icon-[lucide--pencil]" />
            </Button>
            <Button
              :tooltip="$t('g.removeKeybinding')"
              variant="textonly"
              size="icon"
              :class="actionButtonClass"
              :aria-label="$t('g.removeKeybinding')"
              @click="emit('removeSingle', index)"
            >
              <i class="icon-[lucide--trash-2]" />
            </Button>
          </div>
        </div>
      </div>
    </TableCell>
  </TableRow>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TableCell from '@comfyorg/design-system/table/TableCell'
import TableRow from '@comfyorg/design-system/table/TableRow'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import type { ComfyCommandImpl } from '@comfyorg/keybindings/commandStore'
import type { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { cn } from '@comfyorg/tailwind-utils'
import { useMediaQuery } from '@vueuse/core'
import { RovingFocusItem } from 'reka-ui'
import { computed } from 'vue'

import KeybindingList from './KeybindingList.vue'
import KeyComboDisplay from './KeyComboDisplay.vue'

const isCompactLayout = useMediaQuery(
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)',
)

const { command, expanded, selected } = defineProps<{
  command: Pick<ComfyCommandImpl, 'id' | 'source'> & {
    expandable: boolean
    isModified: boolean
    keybindings: KeybindingImpl[]
    label: string
    rowId: string
  }
  expanded: boolean
  selected: boolean
}>()

const emit = defineEmits<{
  activate: []
  add: []
  edit: [binding: KeybindingImpl]
  remove: []
  removeSingle: [index: number]
  reset: []
  rowContextmenu: [event: Event]
  rowDblclick: []
}>()

const rowClass = computed(() =>
  cn(
    isCompactLayout.value &&
      'mb-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 rounded-lg border border-border/50 bg-secondary/20 p-2',
  ),
)

const labelCellClass = computed(() =>
  cn(
    'p-1',
    isCompactLayout.value && 'col-span-2 row-start-1 p-0 whitespace-normal',
  ),
)

const labelClass = computed(() =>
  cn(
    'flex min-w-0 items-center gap-1 truncate',
    isCompactLayout.value && 'overflow-visible whitespace-normal',
    !command.expandable && (isCompactLayout.value ? 'pl-0' : 'pl-5'),
  ),
)

const keybindingsCellClass = computed(() =>
  cn(
    'p-1',
    isCompactLayout.value && 'col-span-2 row-start-2 p-0 whitespace-normal',
  ),
)

const sourceCellClass = computed(() =>
  cn(
    'p-1',
    isCompactLayout.value &&
      'col-span-2 row-start-4 p-0 text-xs text-muted-foreground',
  ),
)

const actionsCellClass = computed(() =>
  cn(
    'p-1',
    isCompactLayout.value && 'col-span-2 row-start-3 justify-self-end p-0',
  ),
)

const actionButtonClass = computed(() =>
  isCompactLayout.value ? 'size-11' : undefined,
)

const expandedRowClass = computed(() =>
  isCompactLayout.value ? 'border-0 hover:bg-transparent' : undefined,
)

const expandedCellClass = computed(() =>
  cn('p-0', isCompactLayout.value && 'block w-full whitespace-normal'),
)

const expandedContentClass = computed(() =>
  cn(isCompactLayout.value ? 'pr-1 pb-2 pl-2' : 'pl-4'),
)

const bindingRowClass = computed(() =>
  cn(
    'flex items-center justify-between border-b border-border/50 py-1.5 last:border-b-0',
    isCompactLayout.value && 'flex-wrap gap-2',
  ),
)

const bindingInfoClass = computed(() =>
  cn(
    'flex items-center gap-4',
    isCompactLayout.value && 'min-w-0 flex-1 flex-wrap gap-2',
  ),
)

function dispatchKeyboardContextMenu(event: KeyboardEvent) {
  if (!(event.currentTarget instanceof HTMLElement)) return
  const { left, bottom } = event.currentTarget.getBoundingClientRect()
  event.currentTarget.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: left,
      clientY: bottom,
    }),
  )
}
</script>
