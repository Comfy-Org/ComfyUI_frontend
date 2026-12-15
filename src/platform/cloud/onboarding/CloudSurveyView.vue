<template>
  <div class="flex max-h-full w-full max-w-md flex-col px-4 sm:px-6">
    <h1
      class="-mb-1 font-inter text-xl/8 font-semibold tracking-wide text-primary-comfy-canvas sm:text-2xl/8"
    >
      {{ $t('cloudOnboarding.survey.title') }}
    </h1>
    <DynamicSurveyForm
      :key="activeSurvey.version"
      :survey="activeSurvey"
      :is-submitting="isSubmitting"
      @submit="onSubmitSurvey"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  isNavigationFailure,
  NavigationFailureType,
  useRouter
} from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getSurveyCompletedStatus,
  submitSurvey
} from '@/platform/cloud/onboarding/auth'
import {
  isSurveyReplayRequested,
  restoreSurveyReplayRequest
} from '@/platform/onboarding/onboardingReplay'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useAuthStore } from '@/platform/auth/stores/authStore'

import DynamicSurveyForm from './survey/DynamicSurveyForm.vue'
import { defaultOnboardingSurvey } from './survey/defaultSurveySchema'

const router = useRouter()
const userCheckRoute = () => ({
  name: 'cloud-user-check',
  query: router.currentRoute.value.query
})
const { t } = useI18n()
const { flags } = useFeatureFlags()
const onboardingSurveyEnabled = computed(() => flags.onboardingSurveyEnabled)

const remoteConfigStore = useRemoteConfigStore()
const activeSurvey = computed(
  () => remoteConfigStore.config.onboarding_survey ?? defaultOnboardingSurvey
)

const isSubmitting = ref(false)

onMounted(async () => {
  if (!onboardingSurveyEnabled.value) {
    await router.replace(userCheckRoute())
    return
  }
  try {
    const surveyCompleted = await getSurveyCompletedStatus(
      useAuthStore().userId
    )
    if (surveyCompleted) {
      await router.replace(userCheckRoute())
      return
    }
    if (!isSurveyReplayRequested(useAuthStore().userId))
      useTelemetry()?.trackSurvey('opened')
  } catch (error) {
    console.error('Failed to check survey status:', error)
  }
})

const onSubmitSurvey = async (payload: Record<string, unknown>) => {
  if (isSubmitting.value) return
  if (!onboardingSurveyEnabled.value) {
    await router.replace(userCheckRoute())
    return
  }
  isSubmitting.value = true
  const replayOwner = useAuthStore().userId
  const replaying = isSurveyReplayRequested(replayOwner)
  if (replayOwner === undefined) {
    reportSurveySubmissionFailure(
      new Error('No signed-in account while submitting the survey')
    )
    isSubmitting.value = false
    return
  }
  const result = await submitSurvey(payload, replayOwner)
  if (result.status === 'cancelled') {
    isSubmitting.value = false
    return
  }
  if (result.status === 'failed') {
    reportSurveySubmissionFailure(result.cause)
    isSubmitting.value = false
    return
  }
  if (result.status === 'stored') {
    useTelemetry()?.trackSurvey('submitted', payload)
  }

  await advanceFromSurvey(replaying, replayOwner)
}

async function advanceFromSurvey(replaying: boolean, replayOwner: string) {
  try {
    const failure = await router.push(userCheckRoute())
    // A newer navigation took over, or something else already moved the user
    // to user check while the survey was saving: both mean onboarding moved on.
    if (
      isNavigationFailure(
        failure,
        NavigationFailureType.cancelled | NavigationFailureType.duplicated
      )
    )
      return
    if (isNavigationFailure(failure)) throw failure
  } catch (error) {
    if (replaying && useAuthStore().userId === replayOwner)
      restoreSurveyReplayRequest(replayOwner)
    reportError(error, {
      surface: 'platform',
      errorType: 'error_navigating_from_onboarding_survey',
      ...(isNavigationFailure(error) && {
        tags: {
          navigation_failure: isNavigationFailure(
            error,
            NavigationFailureType.aborted
          )
            ? 'aborted'
            : error.type
        }
      })
    })
    useToast().error(t('cloudOnboarding.survey.navigationFailed'), {
      description: t('cloudOnboarding.survey.navigationFailedDetail'),
      duration: 5000
    })
  } finally {
    isSubmitting.value = false
  }
}

function reportSurveySubmissionFailure(cause: unknown) {
  reportError(cause, {
    surface: 'platform',
    errorType: 'error_submitting_onboarding_survey'
  })
  useToast().error(t('cloudOnboarding.survey.submitFailed'), {
    description: t('cloudOnboarding.survey.submitFailedDetail'),
    duration: 5000
  })
}
</script>
