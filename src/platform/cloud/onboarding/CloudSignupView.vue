<template>
  <div class="flex w-full flex-col">
    <h1
      class="mt-8 mb-0 text-2xl/snug font-light tracking-tighter text-primary-comfy-canvas sm:text-3xl/snug lg:text-4xl/snug xl:text-5xl/snug 2xl:text-6xl/snug"
    >
      {{ t('auth.signup.title') }}
    </h1>

    <p
      class="mt-8 mb-0 text-base/snug font-medium text-primary-comfy-canvas xl:text-lg/snug"
    >
      {{ t('auth.signup.alreadyHaveAccount') }}
      <RouterLink
        :to="{ name: 'cloud-login', query: route.query }"
        class="text-brand-yellow no-underline transition-all duration-300 hover:underline"
      >
        {{ t('auth.signup.signIn') }}
      </RouterLink>
    </p>

    <Message v-if="!isSecureContext" severity="warning" class="mt-4">
      {{ t('auth.login.insecureContextWarning') }}
    </Message>

    <Message
      v-if="authMode !== 'email' && authError"
      severity="error"
      class="mt-4"
    >
      {{ authError }}
    </Message>

    <CloudSsoRequiredNotice
      v-if="ssoRequiredNotice"
      v-bind="ssoRequiredNotice"
      class="mt-4"
    />

    <div class="mt-12 flex flex-col gap-4 xl:gap-6">
      <template v-if="authMode !== 'email'">
        <CloudSocialAuthButtons
          :google-label="t('auth.signup.signUpWithGoogle')"
          :github-label="t('auth.signup.signUpWithGithub')"
          :show-in-app-browser-notice="showGoogleSsoInAppBrowserNotice"
          @google="signInWithGoogle"
          @github="signInWithGithub"
        />

        <button
          type="button"
          :class="CLOUD_AUTH_LINK_BUTTON_CLASS"
          @click="switchToEmailForm"
        >
          {{ t('auth.login.useEmailInstead') }}
        </button>
      </template>

      <template v-else>
        <Message v-if="isFreeTierEnabled" severity="warning">
          {{ t('auth.signup.emailNotEligibleForFreeTier') }}
        </Message>

        <div
          v-if="regionStatus === 'pending'"
          data-testid="region-check-pending"
          class="flex flex-col gap-6"
        >
          <Skeleton class="h-10 w-full" />
          <Skeleton class="h-10 w-full" />
          <Skeleton class="h-10 w-full" />
        </div>
        <Message v-else-if="regionStatus === 'blocked'" severity="warning">
          {{ t('auth.signup.regionRestrictionChina') }}
        </Message>
        <SignUpForm
          v-else
          ref="signUpForm"
          :auth-error="authError"
          :field-class="CLOUD_AUTH_FIELD_CLASS"
          submit-variant="brand-solid"
          submit-size="brand"
          submit-class="mt-2 w-full"
          @submit="signUpWithEmail"
        />

        <button
          type="button"
          :class="CLOUD_AUTH_LINK_BUTTON_CLASS"
          @click="switchToSocialLogin"
        >
          {{ t('auth.login.backToSocialLogin') }}
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

import { useRegionGate } from '@comfyorg/account-ui/auth/regionGate'

import SignUpForm from '@/platform/auth/signin/forms/SignUpForm.vue'
import Message from '@comfyorg/design-system/message/Message'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import CloudSocialAuthButtons from '@/platform/cloud/onboarding/components/CloudSocialAuthButtons.vue'
import CloudSsoRequiredNotice from '@/platform/cloud/onboarding/components/CloudSsoRequiredNotice.vue'
import { useCloudAuthPage } from '@/platform/cloud/onboarding/composables/useCloudAuthPage'
import { useFreeTierOnboarding } from '@/platform/cloud/onboarding/composables/useFreeTierOnboarding'
import { useSsoSignIn } from '@/platform/cloud/onboarding/composables/useSsoSignIn'
import {
  CLOUD_AUTH_FIELD_CLASS,
  CLOUD_AUTH_LINK_BUTTON_CLASS,
} from '@/platform/cloud/onboarding/constants/authClasses'
import { useTelemetry } from '@comfyorg/telemetry'
import type { SignUpData } from '@/platform/auth/signin/signInSchema'

const { t } = useI18n()
const route = useRoute()
const authActions = useAuthActions()
const telemetry = useTelemetry()
const { flags } = useFeatureFlags()
const { trySso } = useSsoSignIn('cloud_signup')

const { status: regionStatus } = useRegionGate()
const { isFreeTierEnabled } = useFreeTierOnboarding()

const {
  authError,
  authMode,
  ssoRequiredNotice,
  onAuthSuccess,
  isSecureContext,
  showGoogleSsoInAppBrowserNotice,
  switchToEmailForm,
  switchToSocialLogin,
  signInWithGoogle,
  signInWithGithub,
} = useCloudAuthPage({
  isNewUser: true,
  successSummary: 'Sign up Completed',
  defaultRedirect: () => ({ path: '/', query: route.query }),
})

const signUpForm = ref<InstanceType<typeof SignUpForm> | null>(null)

const signUpWithEmail = async (values: SignUpData, turnstileToken?: string) => {
  authError.value = ''
  if (flags.ssoEnabled && (await trySso(values.email, 'email-sign-in'))) return
  const credential = await authActions.signUpWithEmail(
    values.email,
    values.password,
    turnstileToken,
  )
  if (credential) {
    await onAuthSuccess(credential)
  } else {
    // Signup failed while the form is still mounted: re-arm the single-use
    // Turnstile token so the next attempt sends a fresh one.
    signUpForm.value?.resetTurnstile()
  }
}

onMounted(() => {
  telemetry?.trackSignupOpened()
})
</script>
