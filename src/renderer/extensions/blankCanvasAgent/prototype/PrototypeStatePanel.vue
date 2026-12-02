<template>
  <Button
    v-if="!open"
    variant="secondary"
    size="icon-lg"
    class="pointer-events-auto absolute bottom-4 left-4 z-4 border border-border shadow-lg"
    :aria-label="t('blankCanvasAgent.prototypeStates.show')"
    :aria-expanded="false"
    data-testid="blank-canvas-prototype-states-toggle"
    @click="open = true"
  >
    <i class="icon-[lucide--sliders-horizontal]" aria-hidden="true" />
  </Button>
  <aside
    v-else
    class="pointer-events-auto absolute bottom-4 left-4 z-4 flex w-72 flex-col gap-3 rounded-lg border border-border bg-background p-2 shadow-lg"
    data-testid="blank-canvas-prototype-states"
  >
    <div class="flex items-center justify-between pl-2">
      <span class="text-sm font-medium text-foreground">
        {{ t('blankCanvasAgent.prototypeStates.title') }}
      </span>
      <Button
        variant="textonly"
        size="icon"
        :aria-label="t('blankCanvasAgent.prototypeStates.hide')"
        :aria-expanded="true"
        @click="open = false"
      >
        <i class="icon-[lucide--minimize-2]" aria-hidden="true" />
      </Button>
    </div>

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
const {
  user,
  exit,
  cards,
  openFile,
  labels,
  sidePanel,
  searchBar,
  titleWeight
} = usePrototypeStates()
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
const cardOptions = [
  { value: 'large', label: label('cardsLarge') },
  { value: 'compact', label: label('cardsCompact') }
] as const
const openFileOptions = [
  { value: 'card', label: label('openFileCard') },
  { value: 'button', label: label('openFileButton') }
] as const
const labelOptions = [
  { value: 'sentence', label: label('labelsSentence') },
  { value: 'uppercase', label: label('labelsUppercase') }
] as const
const sidePanelOptions = [
  { value: 'show', label: label('sidePanelShow') },
  { value: 'hide', label: label('sidePanelHide') }
] as const
const searchBarOptions = [
  { value: 'outline', label: label('searchBarOutline') },
  { value: 'none', label: label('searchBarNone') }
] as const
const titleWeightOptions = [
  { value: 'medium', label: label('titleWeightMedium') },
  { value: 'regular', label: label('titleWeightRegular') }
] as const
const exitOptions = [
  { value: 'animated', label: label('exitAnimated') },
  { value: 'instant', label: label('exitInstant') }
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
    key: 'cards',
    label: label('cards'),
    value: cards.value,
    options: cardOptions,
    pick: picker(cardOptions, (next) => (cards.value = next))
  },
  {
    key: 'openFile',
    label: label('openFile'),
    value: openFile.value,
    options: openFileOptions,
    pick: picker(openFileOptions, (next) => (openFile.value = next))
  },
  {
    key: 'labels',
    label: label('labels'),
    value: labels.value,
    options: labelOptions,
    pick: picker(labelOptions, (next) => (labels.value = next))
  },
  {
    key: 'sidePanel',
    label: label('sidePanel'),
    value: sidePanel.value,
    options: sidePanelOptions,
    pick: picker(sidePanelOptions, (next) => (sidePanel.value = next))
  },
  {
    key: 'searchBar',
    label: label('searchBar'),
    value: searchBar.value,
    options: searchBarOptions,
    pick: picker(searchBarOptions, (next) => (searchBar.value = next))
  },
  {
    key: 'titleWeight',
    label: label('titleWeight'),
    value: titleWeight.value,
    options: titleWeightOptions,
    pick: picker(titleWeightOptions, (next) => (titleWeight.value = next))
  },
  {
    key: 'exit',
    label: label('exit'),
    value: exit.value,
    options: exitOptions,
    pick: picker(exitOptions, (next) => (exit.value = next))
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
