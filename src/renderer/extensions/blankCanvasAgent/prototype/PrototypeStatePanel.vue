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
  thumbnailEdge,
  version,
  actions,
  emptyRow,
  rowStates,
  scrim
} = usePrototypeStates()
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
const thumbnailEdgeOptions = [
  { value: 'outline', label: label('thumbnailEdgeOutline') },
  { value: 'none', label: label('thumbnailEdgeNone') }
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

const versionOptions = [
  { value: 'a', label: label('versionA') },
  { value: 'b', label: label('versionB') }
] as const
const actionsOptions = [
  { value: 'chips', label: label('actionsChips') },
  { value: 'startList', label: label('actionsStartList') }
] as const
const emptyRowOptions = [
  { value: 'below', label: label('emptyRowBelow') },
  { value: 'above', label: label('emptyRowAbove') }
] as const
const rowStatesOptions = [
  { value: 'tint', label: label('rowStatesTint') },
  { value: 'muted', label: label('rowStatesMuted') }
] as const
const scrimOptions = [
  { value: 'twenty', label: label('scrimTwenty') },
  { value: 'none', label: label('scrimNone') }
] as const
// Options that only change one version's layout.
const VERSION_A_ONLY = new Set(['cards', 'openFile', 'thumbnailEdge'])
const VERSION_B_ONLY = new Set(['actions', 'emptyRow', 'rowStates', 'scrim'])

const allRows = computed(() => [
  {
    key: 'version',
    label: label('version'),
    value: version.value,
    options: versionOptions,
    pick: picker(versionOptions, (next) => (version.value = next))
  },
  {
    key: 'actions',
    label: label('actions'),
    value: actions.value,
    options: actionsOptions,
    pick: picker(actionsOptions, (next) => (actions.value = next))
  },
  {
    key: 'emptyRow',
    label: label('emptyRow'),
    value: emptyRow.value,
    options: emptyRowOptions,
    pick: picker(emptyRowOptions, (next) => (emptyRow.value = next))
  },
  {
    key: 'rowStates',
    label: label('rowStates'),
    value: rowStates.value,
    options: rowStatesOptions,
    pick: picker(rowStatesOptions, (next) => (rowStates.value = next))
  },
  {
    key: 'scrim',
    label: label('scrim'),
    value: scrim.value,
    options: scrimOptions,
    pick: picker(scrimOptions, (next) => (scrim.value = next))
  },
  {
    key: 'user',
    label: label('user'),
    value: user.value,
    options: userOptions,
    pick: picker(userOptions, (next) => (user.value = next))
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
    key: 'thumbnailEdge',
    label: label('thumbnailEdge'),
    value: thumbnailEdge.value,
    options: thumbnailEdgeOptions,
    pick: picker(thumbnailEdgeOptions, (next) => (thumbnailEdge.value = next))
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

const rows = computed(() =>
  allRows.value.filter((row) => {
    if (version.value === 'a') return !VERSION_B_ONLY.has(row.key)
    // The empty workflow row is only in the Chips layout.
    if (row.key === 'emptyRow') return actions.value === 'chips'
    return !VERSION_A_ONLY.has(row.key)
  })
)
</script>
