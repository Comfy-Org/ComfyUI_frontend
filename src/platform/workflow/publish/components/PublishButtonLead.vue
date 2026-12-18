<template>
  <span
    v-if="variant === 'avatar' && phase !== 'ready'"
    class="grid size-5 place-items-center rounded-sm bg-primary text-[11px] font-semibold text-foreground uppercase"
    aria-hidden="true"
  >
    {{ workspaceInitial }}
  </span>
  <span
    v-else-if="variant === 'avatar'"
    class="flex -space-x-1.5"
    aria-hidden="true"
  >
    <span
      v-for="(initial, index) in teammateInitials"
      :key="index"
      class="grid size-5 place-items-center rounded-full border border-secondary bg-muted text-[10px] uppercase"
    >
      {{ initial }}
    </span>
  </span>
  <PublishButtonIcon
    v-else
    :phase
    :progress-style="progressStyle"
    :progress="progress"
    :icon-class="ICON_CLASS[icon]"
  />
</template>

<script setup lang="ts">
import PublishButtonIcon from '@/platform/workflow/publish/components/PublishButtonIcon.vue'
import { ICON_CLASS } from '@/platform/workflow/publish/publishPrototype'
import type {
  ButtonIcon,
  ButtonVariant,
  ProgressStyle,
  PublishPhase
} from '@/platform/workflow/publish/publishPrototype'

const {
  variant,
  phase,
  progressStyle,
  progress,
  icon,
  workspaceInitial,
  teammateInitials
} = defineProps<{
  variant: ButtonVariant
  phase: PublishPhase
  progressStyle: ProgressStyle
  progress: number
  icon: ButtonIcon
  workspaceInitial: string
  teammateInitials: string[]
}>()
</script>
