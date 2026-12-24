<template>
  <div
    role="toolbar"
    :aria-label="copy.controls"
    class="flex h-10 shrink-0 items-center gap-2 px-1 text-foreground"
  >
    <Menu v-model:open="isScenarioMenuOpen" :items="scenarioItems">
      <template #trigger>
        <Button variant="textonly" size="md" class="gap-1 px-2">
          {{ story.scenario.value.title }}
          <Spinner v-if="loading" class="size-3.5" aria-hidden="true" />
          <i
            v-else
            class="icon-[lucide--chevron-down] size-3.5"
            aria-hidden="true"
          />
        </Button>
      </template>
    </Menu>
    <Button
      variant="textonly"
      size="icon"
      :aria-label="copy.restart"
      :tooltip="copy.restart"
      @click="emit('restart')"
    >
      <i class="icon-[lucide--rotate-ccw]" aria-hidden="true" />
    </Button>
    <Button
      v-if="story.mode.value === 'step'"
      variant="secondary"
      size="md"
      class="px-3"
      :disabled="!story.isWaitingForNext.value"
      @click="story.next()"
    >
      {{ copy.next }}
    </Button>
    <span
      v-if="story.caption.value"
      class="truncate text-xs text-muted-foreground"
    >
      {{ story.caption.value }}
    </span>
    <Menu v-model:open="isSettingsOpen" :items="settingItems" align="end">
      <template #trigger>
        <Button
          variant="textonly"
          size="icon"
          class="ml-auto shrink-0"
          :aria-label="copy.settings"
          :tooltip="copy.settings"
        >
          <i class="icon-[lucide--sliders-horizontal]" aria-hidden="true" />
        </Button>
      </template>
    </Menu>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import Spinner from '@comfyorg/design-system/spinner/Spinner'
import { computed, ref } from 'vue'

import { IS_PUBLIC_PROTOTYPE } from '@/prototypes/des1417/protoMode'
import { scenarios } from '@/prototypes/des1417/story/scenarios'
import type {
  PlayMode,
  StoryRunner,
} from '@/prototypes/des1417/story/useStoryRunner'
import type { CursorMotionName } from '@/renderer/extensions/agentEdits/agentCursorMotion'

import { copy } from './copy'

const { loading, story } = defineProps<{
  loading: boolean
  story: StoryRunner
}>()
const theme = defineModel<'dark' | 'light'>('theme', { required: true })
const waitingDot = defineModel<boolean>('waitingDot', { required: true })
const cursorMotion = defineModel<CursorMotionName>('cursorMotion', {
  required: true,
})
const emit = defineEmits<{ restart: []; hide: [] }>()

const isScenarioMenuOpen = ref(false)
const isSettingsOpen = ref(false)

const MODES: { value: PlayMode; label: string }[] = [
  { value: 'you', label: 'You reply' },
  { value: 'auto', label: 'Play by itself' },
  { value: 'step', label: 'One step at a time' },
]
const SPEEDS = [0.5, 1, 2]
const CURSOR_MOTIONS: { value: CursorMotionName; label: string }[] = [
  { value: 'natural', label: 'Natural' },
  { value: 'current', label: 'Current' },
  { value: 'quart', label: 'Quart' },
  { value: 'quint', label: 'Quint' },
]

const scenarioItems = computed<MenuItem[]>(() =>
  scenarios.flatMap(({ id, title, group, tag }, index) => {
    const item: MenuItem = {
      label: title,
      detail: tag,
      checked: () => story.scenarioId.value === id,
      command: () => {
        story.setScenario(id)
        isScenarioMenuOpen.value = false
        emit('restart')
      },
    }
    const startsGroup = index > 0 && scenarios[index - 1].group !== group
    return startsGroup ? [{ separator: true }, item] : [item]
  }),
)

const settingItems = computed<MenuItem[]>(() => [
  ...MODES.map(({ value, label }) => ({
    label,
    checked: () => story.mode.value === value,
    command: () => {
      story.setMode(value)
      isSettingsOpen.value = false
      emit('restart')
    },
  })),
  { separator: true },
  ...SPEEDS.map((value) => ({
    label: `${value}× speed`,
    checked: () => story.speed.value === value,
    command: () => story.setSpeed(value),
  })),
  { separator: true },
  ...(IS_PUBLIC_PROTOTYPE
    ? []
    : [
        {
          label: 'Light theme',
          checked: () => theme.value === 'light',
          command: () => {
            theme.value = theme.value === 'light' ? 'dark' : 'light'
          },
        },
      ]),
  {
    label: 'Yellow dot when waiting for you',
    checked: () => waitingDot.value,
    command: () => {
      waitingDot.value = !waitingDot.value
    },
  },
  {
    label: 'Cursor movement',
    radioGroup: {
      value: () => cursorMotion.value,
      options: CURSOR_MOTIONS.map(({ value, label }) => ({
        value,
        label,
        command: () => {
          cursorMotion.value = value
        },
      })),
    },
  },
  { separator: true },
  {
    label: 'Hide these controls',
    shortcut: 'Ctrl .',
    command: () => emit('hide'),
  },
])
</script>
