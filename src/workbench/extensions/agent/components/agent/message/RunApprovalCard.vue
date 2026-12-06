<script setup lang="ts">
import Card from '@comfyorg/design-system/card/Card'
import { computed, inject, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'
import Button from '@comfyorg/design-system/button/Button'
import { useTelemetry } from '@comfyorg/telemetry'

import { formatCreditsRangeValue } from '@comfyorg/shared-frontend-utils/nodePricing'

import type { RunApprovalPart } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  agentBoundWorkflowActiveKey,
  agentBoundWorkflowIdKey
} from '@/workbench/extensions/agent/components/agent/agentBoundWorkflowId'
import { useRunCostEstimate } from '@/workbench/extensions/agent/composables/useRunCostEstimate'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'

const { part, answering = false } = defineProps<{
  part: RunApprovalPart
  answering?: boolean
}>()
const boundWorkflowId = inject(agentBoundWorkflowIdKey, ref(undefined))
const boundWorkflowActive = inject(agentBoundWorkflowActiveKey, ref(false))
const hideWorkflowName = computed(
  () => !!boundWorkflowId.value && part.workflowId === boundWorkflowId.value
)
const emit = defineEmits<{
  answer: [askId: string, selection: 'run' | 'cancel']
  openWorkflow: [askId: string, workflowId: string, workflowName?: string]
  shown: [askId: string, workflowId: string | null]
}>()

onMounted(() => {
  if (!part.dismissed) emit('shown', part.askId, part.workflowId ?? null)
})

const { t } = useI18n()
const workflowLabel = computed(
  () =>
    part.workflowName?.trim() ||
    part.workflowId?.trim() ||
    t('agent.runApproval.thisWorkflow')
)

const isEstimable = computed(
  () => hideWorkflowName.value && boundWorkflowActive.value
)
const estimateState = useRunCostEstimate(isEstimable)

const shownEstimate = computed(() => {
  const state = estimateState.value
  if (state.status !== 'available' || state.estimate.pricedCount === 0)
    return null
  return state.estimate
})

const costLine = computed(() => {
  const estimate = shownEstimate.value
  if (!estimate) return null
  return t('agent.runApproval.estimateAtLeast', {
    credits: formatCreditsRangeValue(estimate.minUsd, estimate.maxUsd)
  })
})

const conversationStore = useAgentConversationStore()
watch(
  [shownEstimate, () => part.dismissed],
  ([estimate, dismissed]) => {
    if (
      !estimate ||
      dismissed ||
      !conversationStore.markCostEstimateReported(part.askId)
    )
      return
    useTelemetry()?.trackAgentRunCostEstimateShown({
      ask_id: part.askId,
      workflow_id: part.workflowId ?? null,
      min_credits: estimate.minCredits,
      max_credits: estimate.maxCredits,
      priced_count: estimate.pricedCount,
      per_unit_count: estimate.perUnit.length,
      unpriced_count: estimate.unpriced.length,
      coverage: estimate.coverage,
      is_lower_bound: estimate.isLowerBound,
      approximate: estimate.approximate
    })
  },
  { immediate: true }
)
</script>

<template>
  <Card
    surface="secondary"
    data-testid="run-approval-card"
    :data-cost-estimate="estimateState.status"
    :class="
      cn(
        'flex w-full flex-col gap-2 overflow-hidden p-4 shadow-md',
        part.dismissed && 'opacity-50 shadow-none'
      )
    "
  >
    <div class="flex min-w-0 flex-col gap-0.5 text-sm/5">
      <p class="m-0">
        {{
          t(
            hideWorkflowName
              ? 'agent.runApproval.leadBound'
              : 'agent.runApproval.lead'
          )
        }}
      </p>
      <ul
        v-if="!hideWorkflowName"
        class="m-0 min-w-0 list-disc pl-5 text-muted-foreground"
      >
        <li>
          <Button
            v-if="part.workflowId && !part.dismissed"
            type="button"
            variant="link"
            size="unset"
            class="max-w-full justify-start text-left font-normal wrap-break-word whitespace-normal text-inherit underline underline-offset-2"
            @click="
              emit(
                'openWorkflow',
                part.askId,
                part.workflowId,
                part.workflowName
              )
            "
          >
            {{ workflowLabel }}
          </Button>
          <span v-else class="wrap-break-word underline underline-offset-2">
            {{ workflowLabel }}
          </span>
        </li>
      </ul>
      <p
        v-if="costLine"
        class="m-0 text-muted-foreground"
        data-testid="run-approval-cost"
      >
        {{ costLine }}
      </p>
      <p v-if="!part.dismissed" class="m-0 text-muted-foreground">
        {{ t('agent.runApproval.question') }}
      </p>
    </div>

    <p
      v-if="part.dismissed"
      role="status"
      class="m-0 text-sm/5 text-muted-foreground"
    >
      {{ t('agent.askDismissed') }}
    </p>
    <div v-else class="flex h-6 w-full justify-end gap-2">
      <Button
        variant="secondary"
        size="sm"
        :disabled="answering"
        :aria-busy="answering || undefined"
        @click="emit('answer', part.askId, 'cancel')"
      >
        {{ t('agent.runApproval.cancel') }}
      </Button>
      <Button
        variant="primary"
        size="sm"
        :disabled="answering"
        :aria-busy="answering || undefined"
        @click="emit('answer', part.askId, 'run')"
      >
        {{ t('agent.runApproval.run') }}
      </Button>
    </div>
  </Card>
</template>
