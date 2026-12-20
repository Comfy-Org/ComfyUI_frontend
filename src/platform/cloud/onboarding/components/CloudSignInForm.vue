<template>
  <form class="flex flex-col gap-6" @submit.prevent="onSubmit">
    <VeeField v-slot="{ componentField, errors }" name="email">
      <Field :data-invalid="!!errors.length">
        <FieldLabel :for="emailInputId" :class="CLOUD_AUTH_LABEL_CLASS">
          {{ t('auth.login.emailLabel') }}
        </FieldLabel>
        <Input
          v-bind="componentField"
          :id="emailInputId"
          autocomplete="email"
          :class="CLOUD_AUTH_FIELD_CLASS"
          type="text"
          :placeholder="t('auth.login.emailPlaceholder')"
          :aria-invalid="!!errors.length"
        />
        <FieldError v-if="errors.length" :errors />
      </Field>
    </VeeField>

    <VeeField v-slot="{ componentField, errors }" name="password">
      <Field :data-invalid="!!errors.length">
        <FieldLabel
          for="cloud-sign-in-password"
          :class="CLOUD_AUTH_LABEL_CLASS"
        >
          {{ t('auth.login.passwordLabel') }}
        </FieldLabel>
        <AppPasswordInput
          v-bind="componentField"
          id="cloud-sign-in-password"
          autocomplete="current-password"
          :placeholder="t('auth.login.passwordPlaceholder')"
          :class="CLOUD_AUTH_FIELD_CLASS"
          :aria-invalid="!!errors.length"
        />
        <FieldError v-if="errors.length" :errors />

        <router-link
          :to="{ name: 'cloud-forgot-password', query: route.query }"
          class="mt-1 self-start text-sm text-primary-comfy-canvas/70 underline"
        >
          {{ t('auth.login.forgotPassword') }}
        </router-link>
      </Field>
    </VeeField>

    <Message v-if="authError" severity="error">
      {{ authError }}
    </Message>

    <Button
      type="submit"
      variant="brand-solid"
      size="brand"
      class="mt-2 w-full"
      :loading="loading || busy"
      :disabled="!meta.valid"
    >
      {{ t('auth.login.loginButton') }}
    </Button>
  </form>
</template>

<script setup lang="ts">
import { Field as VeeField, useForm } from 'vee-validate'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import Button from '@comfyorg/design-system/button/Button'
import Field from '@comfyorg/design-system/field/Field'
import FieldError from '@comfyorg/design-system/field/FieldError'
import FieldLabel from '@comfyorg/design-system/field/FieldLabel'
import Input from '@comfyorg/design-system/input/Input'
import AppPasswordInput from '@/components/common/AppPasswordInput.vue'
import Message from '@comfyorg/design-system/message/Message'
import {
  CLOUD_AUTH_FIELD_CLASS,
  CLOUD_AUTH_LABEL_CLASS,
} from '@/platform/cloud/onboarding/constants/authClasses'
import { signInSchema } from '@/platform/auth/signin/signInSchema'
import type { SignInData } from '@/platform/auth/signin/signInSchema'
import { useAuthStore } from '@/platform/auth/stores/authStore'

const authStore = useAuthStore()
const loading = computed(() => authStore.loading)

const { t } = useI18n()
const route = useRoute()

const { busy = false } = defineProps<{
  authError?: string
  busy?: boolean
}>()

const emit = defineEmits<{
  submit: [values: SignInData]
}>()

const emailInputId = 'cloud-sign-in-email'

const { handleSubmit, meta } = useForm({
  validationSchema: signInSchema,
  initialValues: { email: '', password: '' },
})

const onSubmit = handleSubmit((values) => emit('submit', values))
</script>
