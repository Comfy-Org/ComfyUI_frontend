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
      <div
        v-for="row in rows"
        :key="row.key"
        class="flex flex-col gap-1 px-2 last:pb-1"
      >
        <span class="text-xs text-muted-foreground">{{ row.label }}</span>
        <ToggleGroup
          :model-value="row.value"
          type="single"
          :allow-empty="false"
          class="flex-wrap justify-start"
          :data-testid="`blank-canvas-prototype-${row.key}`"
          @update:model-value="row.pick"
        >
          <ToggleGroupItem
            v-for="option in row.options"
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
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'

import type { SampleQuery } from './prototypeFixtures'
import { SAMPLE_QUERIES } from './prototypeFixtures'
import { usePrototypeStates } from './prototypeStates'
import { useShellTreatment } from './shellTreatment'

type SearchState = 'empty' | SampleQuery

interface Option<V extends string> {
  value: V
  label: string
}

const emit = defineEmits<{ setQuery: [query: string] }>()

const { t } = useI18n()
const { user, matching } = usePrototypeStates()
const { treatment } = useShellTreatment()
const open = ref(true)
const search = ref<SearchState>('empty')

const label = (key: string) => t(`blankCanvasAgent.prototypeStates.${key}`)

function picker<V extends string>(
  options: readonly Option<V>[],
  apply: (value: V) => void
) {
  return (value: unknown) => {
    const next = options.find((option) => option.value === value)?.value
    if (next) apply(next)
  }
}

const userOptions = [
  { value: 'real', label: label('realUser') },
  { value: 'returning', label: label('returningUser') },
  { value: 'new', label: label('newUser') }
] as const
const shellOptions = [
  { value: 'none', label: label('shellNone') },
  { value: 'scrim', label: label('shellScrim') },
  { value: 'hideToolbars', label: label('shellHideToolbars') }
] as const
const matchingOptions = [
  { value: 'strict', label: label('matchingStrict') },
  { value: 'weak', label: label('matchingWeak') }
] as const
const searchOptions = [
  { value: 'empty', label: label('emptyQuery') },
  { value: 'strongMatch', label: label('strongMatch') },
  { value: 'partialMatch', label: label('partialMatch') },
  { value: 'noMatch', label: label('noMatch') }
] as const

const rows = computed(() => [
  {
    key: 'user',
    label: label('user'),
    value: user.value,
    options: userOptions,
    pick: picker(userOptions, (next) => (user.value = next))
  },
  {
    key: 'shell',
    label: label('shell'),
    value: treatment.value,
    options: shellOptions,
    pick: picker(shellOptions, (next) => (treatment.value = next))
  },
  {
    key: 'matching',
    label: label('matching'),
    value: matching.value,
    options: matchingOptions,
    pick: picker(matchingOptions, (next) => (matching.value = next))
  },
  {
    key: 'search',
    label: label('search'),
    value: search.value,
    options: searchOptions,
    pick: picker(searchOptions, (next) => {
      search.value = next
      emit('setQuery', next === 'empty' ? '' : SAMPLE_QUERIES[next])
    })
  }
])
</script>
