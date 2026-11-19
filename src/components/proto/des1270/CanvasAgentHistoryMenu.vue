<script setup lang="ts">
import { useTimestamp } from '@vueuse/core'
import {
  ListboxContent,
  ListboxFilter,
  ListboxItem,
  ListboxRoot,
  PopoverRoot,
  PopoverTrigger
} from 'reka-ui'
import type { AcceptableValue } from 'reka-ui'
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import Switch from '@comfyorg/design-system/switch/Switch'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import ChatNodeLine from '@/workbench/extensions/agent/components/agent/ChatNodeLine.vue'
import ChatStatusMark from '@/workbench/extensions/agent/components/agent/ChatStatusMark.vue'
import ChatTile from '@/workbench/extensions/agent/components/agent/ChatTile.vue'

import type { HistoryMenuRow } from './chatHistoryMenu'
import { filterRows, relativeTime } from './chatHistoryMenu'

const {
  rows,
  currentId = null,
  showPinsToggle = false,
  tiles = false
} = defineProps<{
  rows: HistoryMenuRow[]
  currentId?: string | null
  showPinsToggle?: boolean
  tiles?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; archive: [id: string] }>()

const { t, locale } = useI18n()
const settingStore = useSettingStore()
const commandStore = useCommandStore()
const now = useTimestamp({ interval: 30_000 })

const open = ref(false)
const query = ref('')
const shown = computed(() => filterRows(rows, query.value))
const switchId = useId()

const pinsShown = computed({
  get: () => !settingStore.get('Comfy.Agent.CanvasPinsHidden'),
  set: () => void commandStore.execute('Comfy.Canvas.ToggleAgentPins')
})

function onOpenChange(value: boolean): void {
  open.value = value
  if (value) query.value = ''
}

function onSelect(id: AcceptableValue): void {
  if (typeof id !== 'string') return
  open.value = false
  emit('select', id)
}
</script>

<template>
  <PopoverRoot :open @update:open="onOpenChange">
    <PopoverTrigger as-child>
      <slot />
    </PopoverTrigger>
    <PopoverContent
      side="bottom"
      align="start"
      :side-offset="6"
      data-testid="chat-history-menu"
      class="flex w-80 flex-col overflow-hidden rounded-xl p-0 shadow-lg"
    >
      <ListboxRoot
        :model-value="currentId ?? undefined"
        highlight-on-hover
        class="flex min-h-0 flex-col"
        @update:model-value="onSelect"
      >
        <div class="border-b border-border px-3 py-2">
          <ListboxFilter
            v-model="query"
            auto-focus
            :placeholder="t('agent.canvas.searchChats')"
            :aria-label="t('agent.canvas.searchChats')"
            class="w-full border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ListboxContent class="max-h-80 overflow-y-auto p-1">
          <p
            v-if="!shown.length"
            class="m-0 px-3 py-6 text-center text-sm text-muted-foreground"
          >
            {{
              query ? t('agent.canvas.noChatsMatch') : t('agent.historyEmpty')
            }}
          </p>
          <template v-if="tiles">
            <ListboxItem
              v-for="row in shown"
              :key="row.id"
              :value="row.id"
              data-testid="chat-history-menu-row"
              class="mb-1 block cursor-pointer rounded-lg outline-none last:mb-0 data-highlighted:bg-secondary"
            >
              <ChatTile
                :title="row.title"
                :time="relativeTime(row.updatedAt, now, locale, 'narrow')"
                :preview="row.preview"
                :nodes="
                  row.subtitle
                    ? {
                        label: row.subtitle,
                        onWorkflow: row.onWorkflow ?? false,
                        nodeList: row.nodeList ?? ''
                      }
                    : undefined
                "
                :status="row.status"
                :current="row.id === currentId"
                :selectable="false"
                @archive="emit('archive', row.id)"
              />
            </ListboxItem>
          </template>
          <ListboxItem
            v-for="row in tiles ? [] : shown"
            :key="row.id"
            :value="row.id"
            data-testid="chat-history-menu-row"
            :class="
              cn(
                'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none data-highlighted:bg-secondary',
                row.id === currentId && 'bg-secondary'
              )
            "
          >
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate">{{
                row.title.trim() || t('agent.untitledChat')
              }}</span>
              <ChatNodeLine
                v-if="row.subtitle"
                :label="row.subtitle"
                :on-workflow="row.onWorkflow"
                :node-list="row.nodeList"
              />
              <span class="text-xs text-muted-foreground">{{
                relativeTime(row.updatedAt, now, locale)
              }}</span>
            </span>
            <ChatStatusMark :status="row.status" />
            <i
              v-if="row.id === currentId"
              aria-hidden="true"
              data-testid="chat-history-menu-current"
              class="icon-[lucide--check]"
            />
          </ListboxItem>
        </ListboxContent>
      </ListboxRoot>
      <div
        v-if="showPinsToggle"
        class="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-sm"
      >
        <label :for="switchId">{{ t('agent.canvas.showPinsOnCanvas') }}</label>
        <Switch :id="switchId" v-model="pinsShown" />
      </div>
    </PopoverContent>
  </PopoverRoot>
</template>
