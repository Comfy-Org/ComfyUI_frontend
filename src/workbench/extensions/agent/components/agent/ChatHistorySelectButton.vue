<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ResolvedTabPrimaryStatus } from '@/platform/workflow/management/components/tabs/workflowTabStatus'
import WorkflowTabStatus from '@/platform/workflow/management/components/tabs/WorkflowTabStatus.vue'

const {
  title,
  subtitle,
  status,
  loading = false,
  failed = false,
  soft = false,
} = defineProps<{
  title: string
  subtitle?: string
  status?: ResolvedTabPrimaryStatus
  loading?: boolean
  failed?: boolean
  soft?: boolean
}>()
const emit = defineEmits<{ select: [] }>()
const { t } = useI18n()
const displayTitle = computed(() => title.trim() || t('agent.untitledChat'))
const errorId = useId()
</script>

<template>
  <div class="flex min-w-0 flex-1 flex-col">
    <Button
      type="button"
      variant="textonly"
      size="unset"
      :aria-busy="loading"
      :aria-label="displayTitle"
      :aria-describedby="failed ? errorId : undefined"
      :disabled="loading"
      :class="
        cn(
          'min-w-0 justify-start gap-2 py-2 text-left text-xs font-normal hover:bg-transparent',
          subtitle ? 'items-start' : 'items-center',
          soft ? 'text-foreground/85' : 'text-foreground',
        )
      "
      @click="emit('select')"
    >
      <span
        v-if="loading"
        :class="
          cn(
            'inline-flex size-4 shrink-0 items-center justify-center',
            subtitle && 'mt-px',
          )
        "
      >
        <i
          aria-hidden="true"
          class="icon-[lucide--loader-circle] size-3.5 animate-spin text-muted-foreground"
        />
      </span>
      <WorkflowTabStatus
        v-else
        :status
        :reserve-space="true"
        :class="subtitle ? 'mt-px' : undefined"
      />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate">{{ displayTitle }}</span>
        <span v-if="subtitle" class="truncate text-xs text-muted-foreground">{{
          subtitle
        }}</span>
      </span>
    </Button>
    <span v-if="loading" role="status" class="sr-only">{{
      t('g.loading')
    }}</span>
    <Message
      v-if="failed"
      :id="errorId"
      severity="error"
      class="mt-1 whitespace-normal"
    >
      {{ t('agent.historyOpenFailed') }}
    </Message>
  </div>
</template>
