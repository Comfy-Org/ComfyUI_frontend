<template>
  <Teleport to="body">
    <Button
      v-if="!store.overlayOpen"
      variant="secondary"
      size="md"
      class="fixed bottom-4 left-16 z-overlay shadow-lg"
      data-testid="publish-prototype-open"
      @click="store.overlayOpen = true"
    >
      <i class="icon-[lucide--sliders-horizontal]" aria-hidden="true" />
      {{ $t('publishPrototype.overlay.open') }}
    </Button>
    <section
      v-else
      class="fixed bottom-4 left-16 z-overlay flex max-h-[calc(100dvh-2rem)] w-76 flex-col gap-3 overflow-y-auto rounded-xl border bg-background p-3 text-xs text-foreground shadow-2xl"
      data-testid="publish-prototype-overlay"
    >
      <header class="flex items-center justify-between">
        <h2 class="my-0 text-sm font-semibold">
          {{ $t('publishPrototype.overlay.title') }}
        </h2>
        <Button
          variant="muted-textonly"
          size="icon-sm"
          :aria-label="$t('publishPrototype.overlay.close')"
          @click="store.overlayOpen = false"
        >
          <i class="icon-[lucide--x] size-3.5" />
        </Button>
      </header>

      <div
        v-for="group in groups"
        :key="group.key"
        class="flex flex-col gap-1.5"
      >
        <span class="text-muted-foreground">{{ group.title }}</span>
        <div class="flex flex-wrap gap-1">
          <Button
            v-for="option in group.options"
            :key="option.value"
            :variant="option.selected ? 'inverted' : 'secondary'"
            size="sm"
            :data-testid="`publish-prototype-${group.key}-${option.value}`"
            @click="option.select()"
          >
            {{ option.label }}
          </Button>
        </div>
      </div>

      <label class="flex flex-col gap-1.5">
        <span class="text-muted-foreground">
          {{ $t('publishPrototype.overlay.workspaceName') }}
        </span>
        <Input
          v-model="store.settings.workspaceName"
          class="h-7 px-2 text-xs"
        />
      </label>

      <div class="flex flex-col gap-1.5">
        <span class="text-muted-foreground">
          {{ $t('publishPrototype.overlay.labels') }}
        </span>
        <Input
          v-for="field in labelFields"
          :key="field.key"
          v-model="store.settings[field.key]"
          :placeholder="field.placeholder"
          :aria-label="field.placeholder"
          class="h-7 px-2 text-xs"
        />
      </div>

      <label
        v-for="toggle in toggles"
        :key="toggle.key"
        class="flex cursor-pointer items-center justify-between gap-2"
      >
        <span>{{ toggle.label }}</span>
        <Switch v-model="store.settings[toggle.key]" />
      </label>

      <footer class="flex justify-end gap-1">
        <Button variant="secondary" size="sm" @click="store.reset()">
          {{ $t('publishPrototype.overlay.resetRun') }}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          @click="(store.resetSettings(), store.reset())"
        >
          {{ $t('publishPrototype.overlay.resetAll') }}
        </Button>
      </footer>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Switch from '@comfyorg/design-system/switch/Switch'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  BUILD_SECONDS,
  BUTTON_ICONS,
  BUTTON_VARIANTS,
  HANDOFFS,
  POPOVER_STYLES,
  PROGRESS_STYLES
} from '@/platform/workflow/publish/publishPrototype'
import type {
  PublishPhase,
  PublishPrototypeSettings
} from '@/platform/workflow/publish/publishPrototype'
import { usePublishPrototypeStore } from '@/platform/workflow/publish/stores/publishPrototypeStore'

type ChoiceKey = 'variant' | 'progress' | 'popover' | 'icon' | 'handoff'
type LabelKey = 'idleLabel' | 'busyLabel' | 'readyLabel'
type ToggleKey = 'freeWorkspace' | 'failBuild'

const PHASES: readonly PublishPhase[] = ['idle', 'building', 'ready', 'failed']

const store = usePublishPrototypeStore()
const { t } = useI18n()

function choiceGroup<K extends ChoiceKey>(
  key: K,
  values: readonly PublishPrototypeSettings[K][],
  labelPrefix: string
) {
  return {
    key,
    title: t(`publishPrototype.overlay.${key}`),
    options: values.map((value) => ({
      value: String(value),
      label: t(`publishPrototype.overlay.${labelPrefix}.${value}`),
      selected: store.settings[key] === value,
      select: () => {
        store.settings[key] = value
      }
    }))
  }
}

const groups = computed(() => [
  choiceGroup('variant', BUTTON_VARIANTS, 'variants'),
  choiceGroup('progress', PROGRESS_STYLES, 'progressStyles'),
  choiceGroup('popover', POPOVER_STYLES, 'popoverStyles'),
  choiceGroup('icon', BUTTON_ICONS, 'icons'),
  choiceGroup('handoff', HANDOFFS, 'handoffs'),
  {
    key: 'state',
    title: t('publishPrototype.overlay.state'),
    options: PHASES.map((phase) => ({
      value: phase,
      label: t(`publishPrototype.overlay.states.${phase}`),
      selected: store.phase === phase,
      select: () => (phase === 'idle' ? store.reset() : store.jumpTo(phase))
    }))
  },
  {
    key: 'buildSeconds',
    title: t('publishPrototype.overlay.buildSeconds'),
    options: BUILD_SECONDS.map((seconds) => ({
      value: String(seconds),
      label: t('publishPrototype.overlay.seconds', { seconds }),
      selected: store.settings.buildSeconds === seconds,
      select: () => {
        store.settings.buildSeconds = seconds
      }
    }))
  }
])

const labelFields = computed<{ key: LabelKey; placeholder: string }[]>(() => [
  { key: 'idleLabel', placeholder: t('publishPrototype.publish') },
  { key: 'busyLabel', placeholder: t('publishPrototype.gettingReady') },
  { key: 'readyLabel', placeholder: t('publishPrototype.inviteTeammates') }
])

const toggles = computed<{ key: ToggleKey; label: string }[]>(() => [
  {
    key: 'freeWorkspace',
    label: t('publishPrototype.overlay.freeWorkspace')
  },
  { key: 'failBuild', label: t('publishPrototype.overlay.failBuild') }
])
</script>
