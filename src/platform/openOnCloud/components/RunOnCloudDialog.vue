<template>
  <MissingModelsCard
    v-if="state.kind === 'missingModels'"
    :models="state.models"
    :signed-in="isLoggedIn"
    :recovering="!!uploadModels"
    @dismiss="dismiss"
    @sign-in="emit('signInToUpload')"
  />
  <DeploySetupCard
    v-else-if="state.kind === 'deploySetup'"
    :title="$t('openOnCloud.deploySetupDialog.missingTitle')"
    :missing="missingRows"
    :body="$t('openOnCloud.deploySetupDialog.missingBody')"
    :initial-correlation-id="platformClicked ? undefined : correlationId"
    @platform-clicked="platformClicked = true"
    @done="finish"
    @dismiss="dismiss"
  />
  <RunOnCloudCard
    v-else-if="state.kind === 'ready' || !uploadBatch"
    :asks-to-sign-in="state.kind === 'ready' ? state.asksToSignIn : !isLoggedIn"
    :workspace-id="state.kind === 'ready' ? state.workspaceId : undefined"
    :unchecked-inputs="
      state.kind === 'ready' ? state.uncheckedInputs : undefined
    "
    :needs-consent="state.kind !== 'ready'"
    :checking="state.kind === 'checking' && (!requestCheck || checkRequested)"
    @check="(dontAskAgain) => startCheck('button', dontAskAgain)"
    @done="finish"
    @dismiss="dismiss"
  />
</template>

<script setup lang="ts">
import { useTelemetry } from '@comfyorg/telemetry'
import type { RunOnCloudTelemetryEvent } from '@comfyorg/telemetry/types'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { createJourneyId } from '@/platform/billing/utils/checkoutJourney'

import {
  saveAskBeforeCloudCheck,
  skipsCloudCheckQuestion
} from '@/platform/openOnCloud/cloudCheckConsent'
import DeploySetupCard from '@/platform/openOnCloud/components/DeploySetupCard.vue'
import RunOnCloudCard from '@/platform/openOnCloud/components/RunOnCloudCard.vue'
import MissingModelsCard from '@/platform/openOnCloud/components/MissingModelsCard.vue'
import type { RunOnCloudModalState } from '@/platform/openOnCloud/runOnCloudModalState'
import { runOnCloudModalState } from '@/platform/openOnCloud/runOnCloudModalState'
import { useCloudWorkflowCheckStore } from '@/platform/openOnCloud/stores/cloudWorkflowCheckStore'
import { useLocalModelUploadStore } from '@/platform/openOnCloud/stores/localModelUploadStore'
import type { MissingModel } from '@/platform/openOnCloud/stores/localModelUploadStore'
import { extractCustomNodeName } from '@/platform/customNodes/manager/utils/packUtils'
import { cloudGapRows } from '@/platform/openOnCloud/cloudGapRows'
import { getMissingModelsRunOnCloudAttribution } from '@/platform/telemetry/utils/missingModelTelemetry'
import { useNodeDefStore } from '@/stores/nodeDefStore'

const { uploadBatch, requestCheck } = defineProps<{
  uploadBatch?: { models: MissingModel[]; owner: string }
  requestCheck?: (signal: AbortSignal) => boolean
}>()

const emit = defineEmits<{
  done: []
  dismiss: []
  signInToUpload: []
}>()

const correlationId = createJourneyId()
const platformClicked = ref(false)
const checkRequested = ref(false)
const checkConsent = new AbortController()
onBeforeUnmount(() => checkConsent.abort())
const startsWithoutAsking = !!requestCheck && skipsCloudCheckQuestion()

function startCheck(trigger: 'button' | 'remembered', dontAskAgain = false) {
  if (checkRequested.value || !requestCheck?.(checkConsent.signal)) return
  checkRequested.value = true
  useTelemetry()?.trackRunOnCloudEvent({
    name: 'app:run_on_cloud_check_started',
    properties: {
      source: 'cloud_button',
      trigger,
      dont_ask_again: dontAskAgain,
      correlation_id: correlationId
    }
  })
  if (dontAskAgain) void saveAskBeforeCloudCheck(false)
}

onMounted(() => {
  if (!startsWithoutAsking) return
  startCheck('remembered')
  if (state.value.kind === 'checking') trackConsentShown()
})

const { state: check } = storeToRefs(useCloudWorkflowCheckStore())
const uploads = useLocalModelUploadStore()
const { activeModels, isUploading, owner, retryBatches } = storeToRefs(uploads)
const { isLoggedIn } = useCurrentUser()
const { flags } = useFeatureFlags()
const uploadModels = computed(() => {
  if (uploadBatch && uploadBatch.owner !== owner.value) return
  if (isUploading.value) return activeModels.value
  const models = uploadBatch && toRaw(uploadBatch.models)
  if (
    models &&
    (flags.openOnCloudModelUploadEnabled || uploads.canFinish(models)) &&
    (activeModels.value === models || retryBatches.value.includes(models))
  )
    return models
})
const state = computed(() => {
  if (uploadModels.value)
    return { kind: 'missingModels' as const, models: uploadModels.value }
  if (uploadBatch || (requestCheck && !checkRequested.value))
    return { kind: 'checking' as const }
  return runOnCloudModalState(check.value, { signedIn: isLoggedIn.value })
})
const nodeDefStore = useNodeDefStore()
const missingRows = computed(() =>
  check.value.phase === 'answered' && check.value.verdict.kind === 'missing'
    ? cloudGapRows(check.value.verdict.gaps, (nodeType) =>
        extractCustomNodeName(
          nodeDefStore.nodeDefsByName[nodeType]?.python_module
        )
      )
    : []
)
watch([owner, uploadModels], ([currentOwner, models]) => {
  if (uploadBatch && (uploadBatch.owner !== currentOwner || !models))
    emit('dismiss')
})

function dialogShownEvent(
  shown: Exclude<RunOnCloudModalState, { kind: 'checking' }>
): RunOnCloudTelemetryEvent {
  const name = 'app:run_on_cloud_dialog_shown'
  const source = 'cloud_button'
  const correlation_id = correlationId
  switch (shown.kind) {
    case 'ready':
      return {
        name,
        properties: {
          state: 'ready',
          source,
          correlation_id,
          asks_to_sign_in: shown.asksToSignIn,
          unchecked_input_count: shown.uncheckedInputs.length
        }
      }
    case 'deploySetup':
      return {
        name,
        properties: { state: 'deploy_setup', source, correlation_id }
      }
    case 'missingModels':
      return {
        name,
        properties: {
          state: 'missing_models',
          source,
          correlation_id,
          missing_model_count: shown.models.length,
          ...getMissingModelsRunOnCloudAttribution()
        }
      }
  }
}

function asksBeforeCheck() {
  return !!requestCheck && !uploadBatch && !checkRequested.value
}

let lastShown: Exclude<RunOnCloudModalState['kind'], 'checking'> | undefined
let consentShown = false

function trackConsentShown() {
  if (consentShown || !asksBeforeCheck()) return
  consentShown = true
  useTelemetry()?.trackRunOnCloudEvent({
    name: 'app:run_on_cloud_dialog_shown',
    properties: {
      state: 'consent',
      source: 'cloud_button',
      correlation_id: correlationId
    }
  })
}

watch(
  state,
  (shown) => {
    if (shown.kind !== 'checking') {
      lastShown = shown.kind
      useTelemetry()?.trackRunOnCloudEvent(dialogShownEvent(shown))
      return
    }
    if (!startsWithoutAsking) trackConsentShown()
  },
  { immediate: true }
)

type ClosedProperties = Extract<
  RunOnCloudTelemetryEvent,
  { name: 'app:run_on_cloud_dialog_closed' }
>['properties']

const SHOWN_STATE = {
  ready: 'ready',
  deploySetup: 'deploy_setup',
  missingModels: 'missing_models'
} as const satisfies Record<
  Exclude<RunOnCloudModalState['kind'], 'checking'>,
  ClosedProperties['state']
>

function closedState(): ClosedProperties['state'] {
  if (lastShown) return SHOWN_STATE[lastShown]
  return asksBeforeCheck() ? 'consent' : 'checking'
}

let outcome: ClosedProperties['outcome'] = 'closed'

function finish() {
  outcome = 'done'
  emit('done')
}

function dismiss() {
  outcome = 'dismissed'
  emit('dismiss')
}

onBeforeUnmount(() => {
  useTelemetry()?.trackRunOnCloudEvent({
    name: 'app:run_on_cloud_dialog_closed',
    properties: {
      source: 'cloud_button',
      state: closedState(),
      outcome,
      correlation_id: correlationId
    }
  })
})
</script>
