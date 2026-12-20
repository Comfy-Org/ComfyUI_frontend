<template>
  <div class="flex w-full flex-col">
    <h1
      data-testid="cloud-login-title"
      class="mt-8 mb-0 text-2xl/snug font-light tracking-tighter text-primary-comfy-canvas sm:text-3xl/snug lg:text-4xl/snug xl:text-5xl/snug 2xl:text-6xl/snug"
    >
      {{ t('auth.login.title') }}
    </h1>

    <p
      class="mt-8 mb-0 text-base/snug font-medium text-primary-comfy-canvas xl:text-lg/snug"
    >
      {{ t('auth.login.cloudNewUser') }}
      <RouterLink
        :to="{ name: 'cloud-signup', query: route.query }"
        class="text-brand-yellow no-underline transition-all duration-300 hover:underline"
      >
        {{ t('auth.login.cloudSignUp') }}
      </RouterLink>
      <span v-if="freeRunsSuffix">{{ ' ' + freeRunsSuffix }}</span>
    </p>

    <Message v-if="!isSecureContext" severity="warning" class="mt-4">
      {{ t('auth.login.insecureContextWarning') }}
    </Message>

    <Message v-if="ssoErrorKey" severity="error" class="mt-4">
      {{ t(ssoErrorKey) }}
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
          :google-label="t('auth.login.loginWithGoogle')"
          :github-label="t('auth.login.loginWithGithub')"
          :show-in-app-browser-notice="showGoogleSsoInAppBrowserNotice"
          @google="signInWithGoogle"
          @github="signInWithGithub"
        />

        <template v-if="flags.ssoEnabled && !ssoRequiredNotice">
          <CloudSsoSignIn
            v-if="authMode === 'sso'"
            :state="ssoState"
            @submit="trySso"
          />
          <Button
            v-else
            type="button"
            variant="brand-ghost"
            size="brand"
            class="w-full gap-3"
            @click="switchToSsoForm"
          >
            <i class="icon-[lucide--building-2] size-5" aria-hidden="true" />
            {{ t('auth.sso.continueWithSso') }}
          </Button>
        </template>

        <button
          type="button"
          :class="CLOUD_AUTH_LINK_BUTTON_CLASS"
          data-testid="cloud-login-email"
          @click="switchToEmailForm"
        >
          {{ t('auth.login.useEmailInstead') }}
        </button>
      </template>

      <template v-else>
        <CloudSignInForm
          :auth-error="authError"
          :busy="ssoBusy"
          @submit="signInWithEmail"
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
import { omit } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { readSsoError } from '@comfyorg/account-core/sso'
import { ssoFailureReason } from '@comfyorg/account-core/telemetry'

import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { trackSsoSignInFailed } from '@/platform/auth/sso/ssoTelemetry'
import CloudSignInForm from '@/platform/cloud/onboarding/components/CloudSignInForm.vue'
import CloudSocialAuthButtons from '@/platform/cloud/onboarding/components/CloudSocialAuthButtons.vue'
import CloudSsoRequiredNotice from '@/platform/cloud/onboarding/components/CloudSsoRequiredNotice.vue'
import CloudSsoSignIn from '@/platform/cloud/onboarding/components/CloudSsoSignIn.vue'
import { useCloudAuthPage } from '@/platform/cloud/onboarding/composables/useCloudAuthPage'
import { useSsoSignIn } from '@/platform/cloud/onboarding/composables/useSsoSignIn'
import { CLOUD_AUTH_LINK_BUTTON_CLASS } from '@/platform/cloud/onboarding/constants/authClasses'
import { SSO_ERROR_MESSAGE_KEY } from '@/platform/cloud/onboarding/sso/ssoErrorMessages'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { SignInData } from '@/platform/auth/signin/signInSchema'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const authActions = useAuthActions()
const { flags } = useFeatureFlags()
const { state: ssoState, busy: ssoBusy, trySso } = useSsoSignIn('cloud_login')

const remoteConfigStore = useRemoteConfigStore()
const freeRunsSuffix = computed(() => {
  const offer = remoteConfigStore.config.free_tier_offer
  if (!offer) return null
  const key = offer.requires_google_sign_in
    ? 'auth.login.freeRunsSuffixGoogle'
    : 'auth.login.freeRunsSuffix'
  return t(key, { count: offer.job_allowance })
})

const {
  authError,
  authMode,
  ssoRequiredNotice,
  onAuthSuccess,
  isSecureContext,
  showGoogleSsoInAppBrowserNotice,
  switchToEmailForm,
  switchToSsoForm,
  switchToSocialLogin,
  signInWithGoogle,
  signInWithGithub,
} = useCloudAuthPage({
  successSummary: 'Login Completed',
  defaultRedirect: () => ({ name: 'cloud-user-check' }),
})

const ssoError = readSsoError(route.query.sso_error)
const ssoErrorKey = computed(
  () => flags.ssoEnabled && ssoError && SSO_ERROR_MESSAGE_KEY[ssoError],
)

if (flags.ssoEnabled && ssoError) {
  trackSsoSignInFailed(ssoFailureReason(ssoError), 'cloud_login')
  void router.replace({ query: omit(route.query, ['sso_error']) })
}

const signInWithEmail = async (values: SignInData) => {
  authError.value = ''
  if (flags.ssoEnabled && (await trySso(values.email, 'email-sign-in'))) return
  const credential = await authActions.signInWithEmail(
    values.email,
    values.password,
  )
  if (credential) await onAuthSuccess(credential)
}
</script>
