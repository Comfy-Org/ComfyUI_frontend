<template>
  <div class="w-full max-w-96 overflow-x-hidden p-2 sm:w-96">
    <ApiKeyForm
      v-if="showApiKeyForm"
      @back="showApiKeyForm = false"
      @success="onSuccess"
    />
    <template v-else>
      <!-- Header -->
      <div class="mb-8 flex flex-col gap-4">
        <h1 class="my-0 text-2xl/normal font-medium">
          {{ isSignIn ? t('auth.login.title') : t('auth.signup.title') }}
        </h1>
        <p class="my-0 text-base">
          <span class="text-muted-foreground">{{
            isSignIn
              ? t('auth.login.newUser')
              : t('auth.signup.alreadyHaveAccount')
          }}</span>
          <span
            class="ml-1 cursor-pointer text-blue-500"
            @click="toggleState"
            >{{
              isSignIn ? t('auth.login.signUp') : t('auth.signup.signIn')
            }}</span
          >
        </p>
      </div>

      <Message v-if="!isSecureContext" severity="warning" class="mb-4">
        {{ t('auth.login.insecureContextWarning') }}
      </Message>

      <!-- Form -->
      <SignInForm v-if="isSignIn" @submit="signInWithEmail" />
      <template v-else>
        <div
          v-if="regionStatus === 'pending'"
          data-testid="region-check-pending"
          class="flex flex-col gap-6"
        >
          <Skeleton class="h-10 w-full" />
          <Skeleton class="h-10 w-full" />
          <Skeleton class="h-10 w-full" />
        </div>
        <Message
          v-else-if="regionStatus === 'blocked'"
          severity="warning"
          class="mb-4"
        >
          {{ t('auth.signup.regionRestrictionChina') }}
        </Message>
        <SignUpForm v-else ref="signUpForm" @submit="signUpWithEmail" />
      </template>

      <div class="my-8 flex items-center gap-3">
        <div class="grow border-t" />
        <span class="shrink-0 text-muted-foreground">{{
          t('auth.login.orContinueWith')
        }}</span>
        <div class="grow border-t" />
      </div>

      <!-- Social Login Buttons (hidden if host not whitelisted) -->
      <div class="flex flex-col gap-6">
        <Button
          v-if="desktopHostSso"
          type="button"
          class="h-10"
          variant="secondary"
          data-testid="desktop-host-sso"
          @click="signInWithDesktopHost"
        >
          <i class="mr-2 icon-[lucide--building-2] size-5" aria-hidden="true" />
          {{ t('auth.sso.continueWithSso') }}
        </Button>

        <template v-if="ssoAllowed">
          <Button
            type="button"
            class="h-10"
            variant="secondary"
            @click="signInWithGoogle"
          >
            <i class="pi pi-google mr-2"></i>
            {{
              isSignIn
                ? t('auth.login.loginWithGoogle')
                : t('auth.signup.signUpWithGoogle')
            }}
          </Button>

          <Button
            type="button"
            class="h-10"
            variant="secondary"
            @click="signInWithGithub"
          >
            <i class="mr-2 icon-[lucide--github]"></i>
            {{
              isSignIn
                ? t('auth.login.loginWithGithub')
                : t('auth.signup.signUpWithGithub')
            }}
          </Button>

          <p
            v-if="showGoogleSsoInAppBrowserNotice"
            class="my-0 text-xs text-muted-foreground"
            data-testid="google-sso-in-app-browser-notice"
          >
            {{ t('auth.login.googleSsoInAppBrowserNotice') }}
          </p>
        </template>

        <template v-if="!isCloud">
          <Button
            type="button"
            class="h-10"
            variant="secondary"
            @click="showApiKeyForm = true"
          >
            <img
              src="/assets/images/comfy-logo-mono.svg"
              class="mr-2 size-5"
              :alt="$t('g.comfy')"
            />
            {{ t('auth.login.useApiKey') }}
          </Button>
          <small class="text-center text-muted-foreground">
            {{ t('auth.apiKey.helpText') }}
            <a
              :href="apiKeysUrl"
              target="_blank"
              :rel="platformLinkRel()"
              class="cursor-pointer text-blue-500"
            >
              {{ t('auth.apiKey.generateKey') }}
            </a>
          </small>
        </template>
        <Message
          v-model:visible="authActions.accessError.value"
          :close-label="$t('g.close')"
          severity="info"
          closable
        >
          <template #icon>
            <i class="icon-[lucide--info]" />
          </template>
          {{ t('toastMessages.useApiKeyTip') }}
        </Message>
      </div>

      <!-- Terms & Contact -->
      <p class="mt-8 text-xs text-muted-foreground">
        {{ t('auth.login.termsText') }}
        <a
          :href="termsUrl"
          target="_blank"
          class="cursor-pointer text-blue-500"
        >
          {{ t('auth.login.termsLink') }}
        </a>
        {{ t('auth.login.andText') }}
        <a
          :href="privacyUrl"
          target="_blank"
          class="cursor-pointer text-blue-500"
        >
          {{ t('auth.login.privacyLink') }} </a
        >.
        {{ t('auth.login.questionsContactPrefix') }}
        <a href="mailto:hello@comfy.org" class="cursor-pointer text-blue-500">
          hello@comfy.org</a
        >.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { isEmbeddedWebView } from '@comfyorg/account-core/webviewDetection'
import { useRegionGate } from '@comfyorg/account-ui/auth/regionGate'
import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import {
  desktopHostReportsSignInFailures,
  isDesktopHostSessionActive,
  requestDesktopHostSignIn,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { isHostWhitelisted } from '@/platform/auth/signin/signInHostWhitelist'
import type {
  SignInData,
  SignUpData,
} from '@/platform/auth/signin/signInSchema'
import { useSocialSignIn } from '@/platform/auth/social/useSocialSignIn'
import { isCloud } from '@/platform/distribution/types'
import { productLink } from '@/platform/links/productLink'
import {
  platformLinkRel,
  platformSurfaceLink,
} from '@/platform/workspace/utils/platformLink'
import { normalizeHost } from '@/utils/loopbackHost'

import ApiKeyForm from './forms/ApiKeyForm.vue'
import SignInForm from './forms/SignInForm.vue'
import SignUpForm from './forms/SignUpForm.vue'

const termsUrl = productLink(
  'https://comfy.org/terms-of-service/',
  'sign_in_dialog',
)
const privacyUrl = productLink(
  'https://comfy.org/privacy-policy/',
  'sign_in_dialog',
)

const { onSuccess } = defineProps<{
  onSuccess: () => void
}>()

const { t } = useI18n()
const authActions = useAuthActions()
const isSecureContext = window.isSecureContext
const isSignIn = ref(true)
const showApiKeyForm = ref(false)
const ssoAllowed = isHostWhitelisted(normalizeHost(window.location.hostname))
const showGoogleSsoInAppBrowserNotice = isEmbeddedWebView()
const desktopHostSso = isDesktopHostSessionActive()

const signInWithDesktopHost = async () => {
  if (desktopHostReportsSignInFailures()) {
    if (await requestDesktopHostSignIn()) onSuccess()
    return
  }
  const toast = useToast()
  const continueInBrowser = toast.info(
    t('auth.desktopHost.continueInBrowser'),
    { duration: 6000 },
  )
  const signedIn = await requestDesktopHostSignIn()
  toast.dismiss(continueInBrowser)
  if (signedIn) {
    onSuccess()
    return
  }
  toast.error(t('auth.desktopHost.signInFailed'), { duration: 6000 })
}
const apiKeysUrl = computed(() =>
  platformSurfaceLink('/profile/api-keys', 'sign-in-dialog'),
)

const toggleState = () => {
  isSignIn.value = !isSignIn.value
  showApiKeyForm.value = false
}

const { signInWithGoogle, signInWithGithub } = useSocialSignIn({
  isNewUser: () => !isSignIn.value,
  onSignedIn: onSuccess,
})

const signInWithEmail = async (values: SignInData) => {
  if (await authActions.signInWithEmail(values.email, values.password)) {
    onSuccess()
  }
}

const signUpForm = ref<InstanceType<typeof SignUpForm> | null>(null)

const signUpWithEmail = async (values: SignUpData, turnstileToken?: string) => {
  if (
    await authActions.signUpWithEmail(
      values.email,
      values.password,
      turnstileToken,
    )
  ) {
    onSuccess()
  } else {
    // Signup failed while the form is still mounted: re-arm the single-use
    // Turnstile token so the next attempt sends a fresh one.
    signUpForm.value?.resetTurnstile()
  }
}

const { status: regionStatus } = useRegionGate()

onUnmounted(() => {
  authActions.accessError.value = false
})
</script>
