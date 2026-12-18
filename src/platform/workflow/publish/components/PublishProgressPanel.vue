<template>
  <div class="flex w-80 flex-col gap-4 p-4" data-testid="publish-progress">
    <div class="flex items-baseline justify-between gap-3">
      <h3 class="my-0 text-sm font-semibold">
        {{
          failed
            ? $t('publishPrototype.failedTitle', {
                step: stepLabel(view.currentStep)
              })
            : $t('publishPrototype.progressTitle', { workspace })
        }}
      </h3>
      <span
        v-if="!failed"
        class="shrink-0 text-xs text-muted-foreground tabular-nums"
      >
        {{ $t('publishPrototype.timeLeft', { seconds: view.secondsLeft }) }}
      </span>
    </div>

    <ol v-if="style === 'steps'" class="my-0 flex list-none flex-col gap-2 p-0">
      <li
        v-for="step in view.steps"
        :key="step.id"
        class="flex items-center gap-2 text-xs"
      >
        <i
          :class="cn(STEP_ICON[step.state], 'size-4 shrink-0')"
          aria-hidden="true"
        />
        <span
          :class="
            cn(
              'flex-1',
              step.state === 'waiting' && 'text-muted-foreground',
              step.state === 'failed' && 'text-destructive'
            )
          "
        >
          {{ stepLabel(step.id) }}
        </span>
        <span
          v-if="step.state === 'running'"
          class="text-muted-foreground tabular-nums"
        >
          {{ Math.round(step.progress * 100) }}%
        </span>
      </li>
    </ol>

    <div v-else class="flex flex-col gap-2">
      <div class="h-1 overflow-hidden rounded-full bg-secondary">
        <div
          :class="
            cn(
              'h-full rounded-full transition-[width] duration-300',
              failed ? 'bg-destructive' : 'bg-foreground'
            )
          "
          :style="{ width: `${Math.round(view.progress * 100)}%` }"
        />
      </div>
      <span class="text-xs text-muted-foreground">
        {{ stepLabel(view.currentStep) }}
      </span>
    </div>

    <div class="flex justify-end gap-2">
      <Button
        v-if="failed"
        variant="inverted"
        size="md"
        data-testid="publish-retry"
        @click="emit('retry')"
      >
        {{ $t('publishPrototype.tryAgain') }}
      </Button>
      <Button
        v-else
        variant="secondary"
        size="md"
        data-testid="publish-invite-early"
        @click="emit('invite')"
      >
        <i class="icon-[lucide--user-plus]" aria-hidden="true" />
        {{ inviteLabel }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { useI18n } from 'vue-i18n'

import type {
  BuildView,
  PopoverStyle,
  StepId,
  StepState
} from '@/platform/workflow/publish/publishPrototype'

const STEP_ICON: Record<StepState, string> = {
  waiting: 'icon-[lucide--circle] text-muted-foreground',
  running: 'icon-[lucide--loader-circle] animate-spin',
  done: 'icon-[lucide--circle-check]',
  failed: 'icon-[lucide--circle-alert] text-destructive'
}

const { view, style, workspace, failed, inviteLabel } = defineProps<{
  view: BuildView
  style: PopoverStyle
  workspace: string
  failed: boolean
  inviteLabel: string
}>()

const emit = defineEmits<{ invite: []; retry: [] }>()

const { t } = useI18n()

function stepLabel(id: StepId) {
  return t(`publishPrototype.steps.${id}`)
}
</script>
