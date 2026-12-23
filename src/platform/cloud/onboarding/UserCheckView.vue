<template>
  <CloudLoginViewSkeleton v-if="skeletonType === 'login'" />
  <CloudSurveyViewSkeleton v-else-if="skeletonType === 'survey'" />
  <div v-else-if="error" class="flex h-full items-center justify-center p-8">
    <div class="max-w-[100vw] p-2 text-center lg:w-96">
      <p class="mb-4 text-red-500">{{ errorMessage }}</p>
      <Button :loading="isRetrying" class="w-full" @click="handleRetry">
        {{
          isRetrying
            ? $t('cloudOnboarding.retrying')
            : $t('cloudOnboarding.retry')
        }}
      </Button>
    </div>
  </div>
  <div v-else class="flex items-center justify-center">
    <AppSpinner class="size-8" />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useAsyncState } from '@vueuse/core'
import { computed, nextTick, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import AppSpinner from '@/components/common/AppSpinner.vue'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import {
  getSurveyCompletedStatus,
  getUserCloudStatus,
} from '@/platform/cloud/onboarding/auth'
import { hasPendingDesktopLoginCode } from '@/platform/cloud/onboarding/desktopLoginRedemption'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'
import { withSafeExtensionBoot } from '@/platform/customNodes/safeExtensionBoot'

import CloudLoginViewSkeleton from './skeletons/CloudLoginViewSkeleton.vue'
import CloudSurveyViewSkeleton from './skeletons/CloudSurveyViewSkeleton.vue'

const route = useRoute()
const router = useRouter()
const destination = () => getSafePreviousFullPath(route.query) ?? '/'
const { wrapWithErrorHandlingAsync } = useErrorHandling()
const { flags } = useFeatureFlags()
const onboardingSurveyEnabled = computed(
  () => flags.onboardingSurveyEnabled ?? true,
)

const skeletonType = ref<'login' | 'survey' | 'loading'>('loading')

const hasDesktopSignInToApprove = () =>
  useAuthStore().currentUser !== null && hasPendingDesktopLoginCode()

const desktopLoginApprovalRoute = () => ({
  name: 'cloud-desktop-login',
  query: route.query,
  hash: route.hash,
})

const {
  isLoading,
  error,
  execute: checkUserStatus,
} = useAsyncState(
  wrapWithErrorHandlingAsync(async () => {
    await nextTick()

    if (!onboardingSurveyEnabled.value) {
      await router.replace(
        hasDesktopSignInToApprove()
          ? desktopLoginApprovalRoute()
          : destination(),
      )
      return
    }

    await useAuthStore().awaitUnifiedMint()
    if (useWorkspaceAuthStore().accountScheduledForDeletion) {
      await useAuthActions().logout({
        signInPath: router.resolve({ name: 'cloud-account-deleted' }).href,
        continueToSignInOnError: true,
      })
      return
    }

    const [cloudUserStats, surveyStatus] = await Promise.all([
      getUserCloudStatus(),
      getSurveyCompletedStatus(useAuthStore().userId),
    ])

    // Navigate based on user status
    if (!cloudUserStats) {
      skeletonType.value = 'login'
      await router.replace({ name: 'cloud-login', query: route.query })
      return
    }

    // Survey is required for all users when feature flag is enabled
    if (!surveyStatus) {
      skeletonType.value = 'survey'
      await router.replace({ name: 'cloud-survey', query: route.query })
      return
    }

    if (hasDesktopSignInToApprove()) {
      await router.replace(desktopLoginApprovalRoute())
      return
    }

    // User is fully onboarded (active or whitelist check disabled)
    globalThis.location.href = withSafeExtensionBoot(destination())
  }),
  null,
  { resetOnExecute: false },
)

const errorMessage = computed(() => {
  if (!error.value) return ''

  // Provide user-friendly error messages
  const errorStr = error.value.toString().toLowerCase()

  if (errorStr.includes('network') || errorStr.includes('fetch')) {
    return 'Connection problem. Please check your internet connection.'
  }

  if (errorStr.includes('timeout')) {
    return 'Request timed out. Please try again.'
  }

  return 'Unable to check account status. Please try again.'
})

const isRetrying = computed(() => isLoading.value && !!error.value)

const handleRetry = async () => {
  await checkUserStatus()
}
</script>
