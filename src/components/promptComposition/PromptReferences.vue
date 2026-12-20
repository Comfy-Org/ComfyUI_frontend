<script setup lang="ts">
import { sortBy, uniqBy } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'

import type {
  PromptLibraryEntry,
  PromptVariableSample,
  WiredInput,
} from './promptComposition'
import {
  promptTokenColor,
  promptTokenIssueColor,
  promptTokenNote,
  savedVariableColor,
} from './promptEditorUi'
import type { PromptToken, PromptTokenKind } from './promptReferenceFormats'

const {
  tokens,
  variables,
  wiredInputs = [],
  formatLabel,
  readOnly = false,
  library = [],
  selectedId,
  savedIds = new Set(),
} = defineProps<{
  tokens: readonly PromptToken[]
  variables: PromptVariableSample[]
  wiredInputs?: readonly WiredInput[]
  formatLabel?: string
  readOnly?: boolean
  library?: readonly PromptLibraryEntry[]
  selectedId?: string
  savedIds?: ReadonlySet<string>
}>()
const emit = defineEmits<{
  activate: [variableId: string]
  create: [variableId: string]
  add: []
  adopt: [entry: PromptLibraryEntry]
  rename: [name: string]
  remove: [name: string]
}>()
const { t } = useI18n()
const kindOrder: PromptTokenKind[] = [
  'variable',
  'image',
  'video',
  'audio',
  'subject',
  'object',
  'control',
]

function activate(reference: { activatable: boolean; variableId?: string }) {
  if (reference.activatable && reference.variableId)
    emit('activate', reference.variableId)
}

function create(reference: { variableId?: string }) {
  if (reference.variableId) emit('create', reference.variableId)
}

function toReference(token: PromptToken) {
  const variable = variables.find(({ id }) => id === token.variableId)
  const wired = wiredInputs.find(({ id }) => id === token.variableId)
  const activatable = !!variable && !token.issue
  const selected = !!variable && variable.id === selectedId
  return {
    ...token,
    label: variable?.label ?? wired?.label ?? token.text,
    issue: token.issue && promptTokenNote(token, formatLabel),
    color: promptTokenColor(token, savedIds),
    issueColor: promptTokenIssueColor(token),
    activatable,
    selected,
    pressed: activatable ? selected : undefined,
    creatable: token.issue === 'missingVariable',
  }
}

const libraryItems = computed<MenuItem[]>(() =>
  library.length
    ? library.map((entry) => ({
        key: entry.name,
        label: entry.name,
        swatch: savedVariableColor,
        description: entry.value.split('\n')[0],
        items: [
          {
            label: t('promptComposition.library.insert'),
            icon: 'icon-[lucide--text-cursor-input]',
            command: () => emit('adopt', entry),
          },
          {
            label: t('promptComposition.library.rename'),
            icon: 'icon-[lucide--pencil]',
            command: () => emit('rename', entry.name),
          },
          {
            label: t('g.delete'),
            icon: 'icon-[lucide--trash-2]',
            variant: 'destructive' as const,
            command: () => emit('remove', entry.name),
          },
        ],
      }))
    : [{ label: t('promptComposition.library.empty'), disabled: true }],
)

const references = computed(() =>
  sortBy(
    uniqBy(
      [
        ...tokens.filter(({ kind }) => kind !== 'section'),
        ...variables.map(({ id }): PromptToken => ({
          from: 0,
          to: 0,
          text: `[[${id}]]`,
          kind: 'variable',
          variableId: id,
        })),
      ],
      (token) => token.text,
    ).map(toReference),
    [(reference) => kindOrder.indexOf(reference.kind)],
  ),
)
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <div
      v-if="references.length || !readOnly"
      class="flex flex-wrap items-center gap-2"
      :aria-label="t('promptComposition.references')"
    >
      <template v-for="reference in references" :key="reference.text">
        <TextTooltip :text="reference.issue ?? ''">
          <Tag
            :label="reference.label"
            shape="rounded"
            :interactive="reference.activatable"
            :aria-pressed="reference.pressed"
            :data-selected="reference.selected"
            :style="{ color: reference.color }"
            @click="activate(reference)"
          >
            <template #icon>
              <i
                class="size-2 shrink-0 rounded-full bg-current"
                aria-hidden="true"
              />
            </template>
            <i
              v-if="reference.issue"
              class="icon-[lucide--circle-alert] size-3.5"
              :style="{ color: reference.issueColor }"
              aria-hidden="true"
            />
            <span class="sr-only">{{ reference.issue }}</span>
          </Tag>
        </TextTooltip>
        <Button
          v-if="reference.creatable"
          variant="textonly"
          size="sm"
          :disabled="readOnly"
          :aria-label="
            t('promptComposition.createVariable', {
              name: reference.variableId,
            })
          "
          @click="create(reference)"
          >{{ t('promptComposition.create') }}</Button
        >
      </template>
      <Tag
        v-if="!readOnly"
        label=""
        shape="rounded"
        interactive
        class="size-6 gap-0 px-0"
        :aria-label="t('promptComposition.addVariable')"
        @click="emit('add')"
      >
        <template #icon>
          <i class="icon-[lucide--plus] size-3.5" aria-hidden="true" />
        </template>
      </Tag>
    </div>
    <div class="ml-auto flex flex-wrap items-center gap-2">
      <slot name="format" />
      <Menu
        v-if="!readOnly"
        :items="libraryItems"
        :label="t('promptComposition.library.title')"
      >
        <template #trigger>
          <Tag
            label=""
            shape="rounded"
            interactive
            class="size-6 gap-0 px-0"
            :aria-label="t('promptComposition.library.title')"
          >
            <template #icon>
              <i class="icon-[lucide--bookmark] size-3.5" aria-hidden="true" />
            </template>
          </Tag>
        </template>
      </Menu>
      <slot name="actions" />
    </div>
  </div>
</template>
