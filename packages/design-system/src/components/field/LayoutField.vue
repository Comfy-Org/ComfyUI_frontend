<script setup lang="ts">
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { cn } from '@comfyorg/tailwind-utils'

defineProps<{
  label: string
  tooltip?: string
  singleline?: boolean
}>()
</script>

<template>
  <div
    data-slot="layout-field"
    :class="
      cn('flex gap-2', singleline ? 'items-center justify-between' : 'flex-col')
    "
  >
    <Tooltip :disabled="!tooltip">
      <TooltipTrigger as-child>
        <span
          :class="
            cn(
              'group truncate text-sm text-muted-foreground',
              tooltip ? 'cursor-help' : '',
              singleline ? 'flex-1' : '',
            )
          "
        >
          {{ label }}

          <i
            v-if="tooltip"
            class="relative top-px ml-0.5 icon-[lucide--info] size-3 group-hover:text-primary"
          />
        </span>
      </TooltipTrigger>
      <TooltipContent side="left">{{ tooltip }}</TooltipContent>
    </Tooltip>
    <slot />
  </div>
</template>
