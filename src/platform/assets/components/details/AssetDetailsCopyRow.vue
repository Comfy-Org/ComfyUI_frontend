<template>
  <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
    <dt class="shrink-0 text-white/70">{{ label }}</dt>
    <dd class="m-0 flex min-w-0 items-center gap-2 font-normal">
      <span class="truncate font-mono" :title="value">{{ shortValue }}</span>
      <Tooltip :open="copied">
        <TooltipTrigger as-child>
          <Button
            size="icon-sm"
            variant="muted-textonly"
            class="-my-1 shrink-0 text-white/70 hover:text-white"
            :aria-label="copyLabel"
            :title="copied ? undefined : copyLabel"
            @click="copy"
          >
            <i
              :class="copied ? 'icon-[lucide--check]' : 'icon-[lucide--copy]'"
              aria-hidden="true"
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent aria-label=" " @escape-key-down="copied = false">
          {{ $t('g.copied') }}
        </TooltipContent>
      </Tooltip>
      <span class="sr-only" role="status">
        {{ copied ? $t('g.copied') : '' }}
      </span>
    </dd>
    <dd v-if="copyFailed" class="m-0 flex w-full flex-col gap-1.5">
      <p class="m-0 text-white/70" role="alert">
        {{ $t('assetDetails.copyFailed') }}
      </p>
      <Input
        readonly
        :model-value="value"
        :aria-label="label"
        class="h-8 px-2 font-mono text-xs"
        @focus="selectAll"
        @click="selectAll"
      />
    </dd>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { refAutoReset } from '@vueuse/core'
import { computed, ref } from 'vue'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'

const { label, copyLabel, value } = defineProps<{
  label: string
  copyLabel: string
  value: string
}>()

const { copyToClipboard } = useCopyToClipboard()
const copied = refAutoReset(false, 1500)
const copyFailed = ref(false)

const shortValue = computed(() =>
  value.replace(/^(\w+:)?(.{8}).{2,}(.{12})$/, '$1$2…$3'),
)

async function copy() {
  const success = await copyToClipboard(value, {
    toastOnSuccess: false,
    toastOnError: false,
  })
  copied.value = success
  copyFailed.value = !success
}

function selectAll(event: Event) {
  if (event.target instanceof HTMLInputElement) event.target.select()
}
</script>
