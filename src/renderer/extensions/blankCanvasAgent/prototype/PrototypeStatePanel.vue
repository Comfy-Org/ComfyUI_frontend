<template>
  <aside
    class="pointer-events-auto absolute top-16 left-4 flex w-72 flex-col gap-3 rounded-lg border border-border bg-background p-2 shadow-lg"
    data-testid="blank-canvas-prototype-states"
  >
    <Button
      variant="textonly"
      size="sm"
      class="justify-between"
      :aria-expanded="open"
      :aria-label="
        open
          ? t('blankCanvasAgent.prototypeStates.hide')
          : t('blankCanvasAgent.prototypeStates.show')
      "
      @click="open = !open"
    >
      {{ t('blankCanvasAgent.prototypeStates.title') }}
      <i
        :class="
          open ? 'icon-[lucide--chevron-down]' : 'icon-[lucide--chevron-up]'
        "
        aria-hidden="true"
      />
    </Button>

    <template v-if="open">
      <div class="flex flex-col gap-1 px-2">
        <span class="text-xs text-muted-foreground">
          {{ t('blankCanvasAgent.prototypeStates.user') }}
        </span>
        <ToggleGroup
          :model-value="user"
          type="single"
          :allow-empty="false"
          class="justify-start"
          data-testid="blank-canvas-prototype-user"
          @update:model-value="pickUser"
        >
          <ToggleGroupItem
            v-for="option in userOptions"
            :key="option.value"
            :value="option.value"
            size="sm"
            class="px-2"
          >
            {{ option.label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div class="flex flex-col gap-1 px-2">
        <span class="text-xs text-muted-foreground">
          {{ t('blankCanvasAgent.prototypeStates.shell') }}
        </span>
        <ToggleGroup
          :model-value="treatment"
          type="single"
          :allow-empty="false"
          class="justify-start"
          data-testid="blank-canvas-prototype-shell"
          @update:model-value="pickShell"
        >
          <ToggleGroupItem
            v-for="option in shellOptions"
            :key="option.value"
            :value="option.value"
            size="sm"
            class="px-2"
          >
            {{ option.label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div class="flex flex-col gap-1 px-2 pb-1">
        <span class="text-xs text-muted-foreground">
          {{ t('blankCanvasAgent.prototypeStates.search') }}
        </span>
        <ToggleGroup
          :model-value="search"
          type="single"
          :allow-empty="false"
          class="flex-wrap justify-start"
          data-testid="blank-canvas-prototype-search"
          @update:model-value="pickSearch"
        >
          <ToggleGroupItem
            v-for="option in searchOptions"
            :key="option.value"
            :value="option.value"
            size="sm"
            class="px-2"
          >
            {{ option.label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </template>
  </aside>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'

import type { SampleQuery } from './prototypeFixtures'
import { SAMPLE_QUERIES } from './prototypeFixtures'
import { usePrototypeStates } from './prototypeStates'
import { useShellTreatment } from './shellTreatment'

/**
 * DES-1383 PROTOTYPE ONLY: lets reviewers switch between states without real
 * data, like the Tweaks panel in Mar's prototypes. Shown only with
 * `?blankCanvasStates` in the URL. Delete before the production PRs.
 */
type SearchState = 'empty' | SampleQuery

const emit = defineEmits<{ setQuery: [query: string] }>()

const { t } = useI18n()
const { user } = usePrototypeStates()
const open = ref(true)
const search = ref<SearchState>('empty')

const userOptions = [
  { value: 'real', label: t('blankCanvasAgent.prototypeStates.realUser') },
  {
    value: 'returning',
    label: t('blankCanvasAgent.prototypeStates.returningUser')
  },
  { value: 'new', label: t('blankCanvasAgent.prototypeStates.newUser') }
] as const

const searchOptions = [
  { value: 'empty', label: t('blankCanvasAgent.prototypeStates.emptyQuery') },
  {
    value: 'strongMatch',
    label: t('blankCanvasAgent.prototypeStates.strongMatch')
  },
  {
    value: 'partialMatch',
    label: t('blankCanvasAgent.prototypeStates.partialMatch')
  },
  { value: 'noMatch', label: t('blankCanvasAgent.prototypeStates.noMatch') }
] as const

const { treatment } = useShellTreatment()
const shellOptions = [
  { value: 'none', label: t('blankCanvasAgent.prototypeStates.shellNone') },
  { value: 'scrim', label: t('blankCanvasAgent.prototypeStates.shellScrim') },
  {
    value: 'hideToolbars',
    label: t('blankCanvasAgent.prototypeStates.shellHideToolbars')
  }
] as const

function pickShell(value: unknown): void {
  const next = shellOptions.find((option) => option.value === value)?.value
  if (next) treatment.value = next
}

function pickUser(value: unknown): void {
  const next = userOptions.find((option) => option.value === value)?.value
  if (next) user.value = next
}

function pickSearch(value: unknown): void {
  const state = searchOptions.find((option) => option.value === value)?.value
  if (!state) return
  search.value = state
  emit('setQuery', state === 'empty' ? '' : SAMPLE_QUERIES[state])
}
</script>
