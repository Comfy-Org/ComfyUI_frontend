<template>
  <div class="flex w-full flex-col">
    <h1
      class="mt-8 mb-0 text-2xl/snug font-light tracking-tighter text-primary-comfy-canvas sm:text-3xl/snug lg:text-4xl/snug xl:text-5xl/snug 2xl:text-6xl/snug"
    >
      {{ t('cloudForgotPassword_title') }}
    </h1>

    <p
      class="mt-12 mb-0 text-base/snug font-medium text-primary-comfy-canvas xl:text-lg/snug"
    >
      {{ t('cloudForgotPassword_instructions') }}
    </p>

    <form
      class="mt-16 flex flex-col gap-4 xl:gap-6"
      @submit.prevent="handleSubmit"
    >
      <Field :data-invalid="!!errorMessage">
        <FieldLabel for="reset-email" :class="CLOUD_AUTH_LABEL_CLASS">
          {{ t('cloudForgotPassword_emailLabel') }}
        </FieldLabel>
        <Input
          id="reset-email"
          v-model="email"
          type="email"
          :placeholder="t('cloudForgotPassword_emailPlaceholder')"
          :class="CLOUD_AUTH_FIELD_CLASS"
          :aria-invalid="!!errorMessage"
          autocomplete="email"
          required
        />
        <FieldError v-if="errorMessage">{{ errorMessage }}</FieldError>
      </Field>

      <Message v-if="successMessage" severity="success">
        {{ successMessage }}
      </Message>

      <Button
        type="submit"
        variant="brand-solid"
        size="brand"
        class="mt-2 w-full"
        :loading="loading"
        :disabled="!email || loading"
      >
        {{ t('cloudForgotPassword_sendResetLink') }}
      </Button>

      <button
        type="button"
        :class="CLOUD_AUTH_LINK_BUTTON_CLASS"
        @click="navigateToLogin"
      >
        {{ t('cloudForgotPassword_backToLogin') }}
      </button>
    </form>

    <p class="mt-5 mb-8 text-sm text-primary-comfy-canvas/70">
      {{ t('cloudForgotPassword_didntReceiveEmail') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import Button from '@comfyorg/design-system/button/Button'
import Field from '@comfyorg/design-system/field/Field'
import FieldError from '@comfyorg/design-system/field/FieldError'
import FieldLabel from '@comfyorg/design-system/field/FieldLabel'
import Input from '@comfyorg/design-system/input/Input'
import Message from '@comfyorg/design-system/message/Message'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import {
  CLOUD_AUTH_FIELD_CLASS,
  CLOUD_AUTH_LABEL_CLASS,
  CLOUD_AUTH_LINK_BUTTON_CLASS,
} from '@/platform/cloud/onboarding/constants/authClasses'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const authActions = useAuthActions()

const email = ref('')
const loading = ref(false)
const errorMessage = ref('')
const successMessage = ref('')

let redirectTimer: ReturnType<typeof setTimeout> | undefined

const navigateToLogin = () => {
  void router.push({ name: 'cloud-login', query: route.query })
}

const handleSubmit = async () => {
  if (!email.value) {
    errorMessage.value = t('cloudForgotPassword_emailRequired')
    return
  }

  loading.value = true
  errorMessage.value = ''
  successMessage.value = ''

  const sent = await authActions.sendPasswordReset(email.value)
  loading.value = false

  if (!sent) {
    errorMessage.value = t('cloudForgotPassword_passwordResetError')
    return
  }

  successMessage.value = t('cloudForgotPassword_passwordResetSent')
  redirectTimer = setTimeout(navigateToLogin, 3000)
}

onUnmounted(() => clearTimeout(redirectTimer))
</script>
