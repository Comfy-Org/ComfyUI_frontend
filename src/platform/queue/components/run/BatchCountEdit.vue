<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <div class="batch-count h-full" :aria-label="t('menu.batchCount')">
        <div
          :class="
            cn(
              'flex h-full w-14 overflow-hidden bg-secondary',
              isQueueStatusEnabled ? 'rounded-lg' : 'rounded-l-lg',
            )
          "
        >
          <input
            ref="batchCountInputRef"
            v-model="batchCountInput"
            type="text"
            inputmode="numeric"
            :aria-label="t('menu.batchCount')"
            :class="inputClass"
            @focus="onInputFocus"
            @input="onInput"
            @blur="onInputBlur"
            @keydown.enter.prevent="onInputEnter"
          />
          <div class="flex h-full w-6 flex-col">
            <Button
              variant="secondary"
              size="unset"
              :aria-label="t('g.increment')"
              :class="cn(stepButtonClass, incrementButtonClass)"
              :disabled="isIncrementDisabled"
              @click="incrementBatchCount"
            >
              <TinyChevronIcon rotate-up />
            </Button>
            <Button
              variant="secondary"
              size="unset"
              :aria-label="t('g.decrement')"
              :class="cn(stepButtonClass, decrementButtonClass)"
              :disabled="isDecrementDisabled"
              @click="decrementBatchCount"
            >
              <TinyChevronIcon />
            </Button>
          </div>
        </div>
      </div>
    </TooltipTrigger>
    <TooltipContent side="bottom">{{ t('menu.batchCount') }}</TooltipContent>
  </Tooltip>
</template>

<script lang="ts" setup>
import Button from '@comfyorg/design-system/button/Button'
import TinyChevronIcon from '@comfyorg/design-system/icon/TinyChevronIcon'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { cn } from '@comfyorg/tailwind-utils'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useQueueFeatureFlags } from '@/platform/queue/composables/useQueueFeatureFlags'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useSettingStore } from '@/platform/settings/settingStore'

const { t } = useI18n()
const { isQueueStatusEnabled } = useQueueFeatureFlags()

const queueSettingsStore = useQueueSettingsStore()
const { batchCount } = storeToRefs(queueSettingsStore)

const settingStore = useSettingStore()
const minQueueCount = 1
const maxQueueCount = computed(() =>
  settingStore.get('Comfy.QueueButton.BatchCountLimit'),
)

const batchCountInputRef = ref<HTMLInputElement | null>(null)
const batchCountInput = ref(String(batchCount.value))
const isEditing = ref(false)

const isIncrementDisabled = computed(
  () => batchCount.value >= maxQueueCount.value,
)
const isDecrementDisabled = computed(() => batchCount.value <= minQueueCount)
const inputClass =
  'h-full min-w-0 flex-1 border-none bg-secondary pl-1 pr-0 text-center text-sm font-normal tabular-nums text-foreground outline-none'
const stepButtonClass =
  'h-1/2 w-full rounded-none p-0 text-muted-foreground disabled:cursor-not-allowed'
const incrementButtonClass = 'rounded-tr-none border-b border-border/50'
const decrementButtonClass = 'rounded-br-none'

watch(batchCount, (nextBatchCount) => {
  if (!isEditing.value) {
    batchCountInput.value = String(nextBatchCount)
  }
})

const clampBatchCount = (nextBatchCount: number): number =>
  Math.min(Math.max(nextBatchCount, minQueueCount), maxQueueCount.value)

const setBatchCount = (nextBatchCount: number) => {
  batchCount.value = clampBatchCount(nextBatchCount)
  batchCountInput.value = String(batchCount.value)
}

const incrementBatchCount = () => {
  setBatchCount(batchCount.value * 2)
}

const decrementBatchCount = () => {
  setBatchCount(Math.floor(batchCount.value / 2))
}

const onInputFocus = () => {
  isEditing.value = true
}

const onInput = (event: Event) => {
  const input = event.target as HTMLInputElement
  batchCountInput.value = input.value.replace(/[^0-9]/g, '')
}

const onInputBlur = () => {
  isEditing.value = false
  const parsedInput = Number.parseInt(batchCountInput.value, 10)
  setBatchCount(Number.isNaN(parsedInput) ? minQueueCount : parsedInput)
}

const onInputEnter = () => {
  batchCountInputRef.value?.blur()
}
</script>
