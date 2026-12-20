<script setup lang="ts">
import { computed, useId } from 'vue'

import RadioGroup from '@comfyorg/design-system/radio-group/RadioGroup'
import RadioGroupItem from '@comfyorg/design-system/radio-group/RadioGroupItem'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ValueControlMode } from '@/core/graph/widgets/controlWidget'

type ControlOption = {
  description: string
  mode: ValueControlMode
  icon?: string
  text?: string
  title: string
}

const { modes } = defineProps<{
  modes: ValueControlMode[]
}>()

const settingStore = useSettingStore()
const radioIdPrefix = useId()

const allControlOptions: ControlOption[] = [
  {
    mode: 'fixed',
    icon: 'icon-[lucide--pencil-off]',
    title: 'fixed',
    description: 'fixedDesc',
  },
  {
    mode: 'increment',
    text: '+1',
    title: 'increment',
    description: 'incrementDesc',
  },
  {
    mode: 'increment-wrap',
    icon: 'icon-[lucide--repeat]',
    title: 'incrementWrap',
    description: 'incrementWrapDesc',
  },
  {
    mode: 'decrement',
    text: '-1',
    title: 'decrement',
    description: 'decrementDesc',
  },
  {
    mode: 'randomize',
    icon: 'icon-[lucide--shuffle]',
    title: 'randomize',
    description: 'randomizeDesc',
  },
]

const controlOptions = computed(() =>
  allControlOptions.filter((option) => modes.includes(option.mode)),
)

const widgetControlMode = computed(() =>
  settingStore.get('Comfy.WidgetControlMode'),
)

const controlMode = defineModel<ValueControlMode>()
</script>

<template>
  <div class="w-113 max-w-md space-y-4 p-4">
    <div class="text-sm/tight text-muted-foreground">
      {{ $t('widgets.valueControl.header.prefix') }}
      <span class="font-medium text-foreground">
        {{
          widgetControlMode === 'before'
            ? $t('widgets.valueControl.header.before')
            : $t('widgets.valueControl.header.after')
        }}
      </span>
      {{ $t('widgets.valueControl.header.postfix') }}
    </div>

    <RadioGroup v-model="controlMode" class="flex-col space-y-2">
      <div
        v-for="option in controlOptions"
        :key="option.mode"
        class="flex h-[unset] w-full items-center justify-between gap-7 py-2 text-left"
      >
        <label
          :for="`${radioIdPrefix}-${option.mode}`"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-wrap"
        >
          <div
            class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-secondary"
          >
            <i
              v-if="option.icon"
              :class="option.icon"
              class="text-base text-foreground"
            />
            <span
              v-if="option.text"
              class="text-xs font-normal text-foreground"
            >
              {{ option.text }}
            </span>
          </div>

          <div
            class="flex min-w-0 flex-1 flex-col gap-0.5 text-sm/tight font-normal"
          >
            <div class="text-foreground">
              <span>
                {{ $t(`widgets.valueControl.${option.title}`) }}
              </span>
            </div>
            <div class="text-muted-foreground">
              {{ $t(`widgets.valueControl.${option.description}`) }}
            </div>
          </div>
        </label>

        <RadioGroupItem
          :id="`${radioIdPrefix}-${option.mode}`"
          class="shrink"
          :value="option.mode"
        />
      </div>
    </RadioGroup>
  </div>
</template>
