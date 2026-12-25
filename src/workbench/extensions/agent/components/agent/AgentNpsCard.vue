<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { useTelemetry } from '@comfyorg/telemetry'
import { storeToRefs } from 'pinia'
import { computed, useId, watch } from 'vue'

import {
  AGENT_NPS_SURVEY_ID,
  agentNpsCompletedTurnTick,
  isAgentNpsSurveyDue,
  markAgentNpsSurveyShown,
} from '@/workbench/extensions/agent/services/agent/agentNpsSurvey'
import { useAgentNpsSurveyStore } from '@/workbench/extensions/agent/stores/agent/agentNpsSurveyStore'

const { paused = false } = defineProps<{ paused?: boolean }>()

const SCORES = Array.from({ length: 11 }, (_, score) => score)

const telemetry = useTelemetry()
const reasonId = useId()
const survey = useAgentNpsSurveyStore()
const { score, reason } = storeToRefs(survey)

const due = computed(() => {
  void agentNpsCompletedTurnTick.value
  return isAgentNpsSurveyDue()
})
const visible = computed(
  () =>
    !paused &&
    !!telemetry &&
    survey.offer !== 'closed' &&
    (survey.offer === 'open' || due.value),
)

watch(
  visible,
  (isVisible) => {
    if (!isVisible || survey.offer === 'open') return
    if (!markAgentNpsSurveyShown()) {
      survey.close()
      return
    }
    survey.open()
    telemetry?.trackInAppSurvey('shown', { surveyId: AGENT_NPS_SURVEY_ID })
  },
  { immediate: true },
)

function send() {
  if (score.value === undefined) return
  const why = reason.value.trim()
  telemetry?.trackInAppSurvey('sent', {
    surveyId: AGENT_NPS_SURVEY_ID,
    responses: {
      score: String(score.value),
      ...(why && { reason: why }),
    },
  })
  survey.close()
}

function dismiss() {
  telemetry?.trackInAppSurvey('dismissed', { surveyId: AGENT_NPS_SURVEY_ID })
  survey.close()
}
</script>

<template>
  <section
    v-if="visible"
    data-testid="agent-nps-card"
    :aria-label="$t('agent.npsSurvey.label')"
    class="flex flex-col gap-3 rounded-lg bg-secondary/50 px-4 py-3 text-foreground"
  >
    <div class="flex items-start gap-3">
      <p class="my-0 min-w-0 flex-1 text-sm/5">
        {{ $t('agent.npsSurvey.question') }}
      </p>
      <Button
        type="button"
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="$t('agent.dismiss')"
        class="shrink-0"
        data-testid="agent-nps-dismiss"
        @click="dismiss"
      >
        <i aria-hidden="true" class="icon-[lucide--x] size-5" />
      </Button>
    </div>
    <div role="group" :aria-label="$t('agent.npsSurvey.scoreGroup')">
      <div class="grid grid-cols-11 gap-1">
        <Button
          v-for="value in SCORES"
          :key="value"
          type="button"
          size="sm"
          :variant="score === value ? 'primary' : 'secondary'"
          :aria-pressed="score === value"
          :aria-label="$t('agent.npsSurvey.scoreLabel', { score: value })"
          class="px-0"
          :data-testid="`agent-nps-score-${value}`"
          @click="score = value"
        >
          {{ value }}
        </Button>
      </div>
      <div class="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{{ $t('agent.npsSurvey.low') }}</span>
        <span>{{ $t('agent.npsSurvey.high') }}</span>
      </div>
    </div>
    <template v-if="score !== undefined">
      <label :for="reasonId" class="text-sm">
        {{ $t('agent.npsSurvey.reasonLabel') }}
      </label>
      <Textarea
        :id="reasonId"
        v-model="reason"
        maxlength="1000"
        data-testid="agent-nps-reason"
        class="h-16 resize-none"
      />
      <Button
        type="button"
        size="sm"
        variant="primary"
        class="self-end"
        data-testid="agent-nps-send"
        @click="send"
      >
        {{ $t('agent.npsSurvey.send') }}
      </Button>
    </template>
  </section>
</template>
