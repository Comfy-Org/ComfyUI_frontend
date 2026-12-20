<template>
  <div class="flex flex-col gap-6">
    <div class="mb-8 flex flex-col gap-4">
      <h1 class="my-0 text-2xl/normal font-medium">
        {{ t('auth.apiKey.title') }}
      </h1>
      <p class="my-0 text-base text-muted-foreground">
        {{ t('auth.apiKey.description') }}
        <a
          :href="apiKeyDocsUrl"
          target="_blank"
          class="underline underline-offset-4 hover:text-foreground"
        >
          {{ t('g.learnMore') }}
        </a>
      </p>
    </div>

    <form class="flex flex-col gap-6" @submit.prevent="onSubmit">
      <VeeField v-slot="{ componentField, errors }" name="apiKey">
        <Field :data-invalid="!!errors.length">
          <FieldLabel for="comfy-org-api-key">
            {{ t('auth.apiKey.label') }}
          </FieldLabel>
          <Input
            v-bind="componentField"
            id="comfy-org-api-key"
            autocomplete="off"
            type="password"
            :placeholder="t('auth.apiKey.placeholder')"
            :aria-invalid="!!errors.length"
          />
          <FieldDescription>
            {{ t('auth.apiKey.helpText') }}
            <a :href="apiKeysUrl" target="_blank" :rel="platformLinkRel()">
              {{ t('auth.apiKey.generateKey') }}
            </a>
            <span class="mx-1">•</span>
            <a :href="whitelistDocsUrl" target="_blank">
              {{ t('auth.apiKey.whitelistInfo') }}
            </a>
          </FieldDescription>
          <FieldError v-if="errors.length" :errors />
        </Field>
      </VeeField>

      <div class="mt-4 flex items-center justify-between">
        <Button type="button" variant="textonly" @click="$emit('back')">
          {{ t('g.back') }}
        </Button>
        <Button
          type="submit"
          variant="primary"
          :loading="loading"
          :disabled="loading"
        >
          {{ t('g.save') }}
        </Button>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import { Field as VeeField, useForm } from 'vee-validate'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Field from '@comfyorg/design-system/field/Field'
import FieldDescription from '@comfyorg/design-system/field/FieldDescription'
import FieldError from '@comfyorg/design-system/field/FieldError'
import FieldLabel from '@comfyorg/design-system/field/FieldLabel'
import Input from '@comfyorg/design-system/input/Input'
import {
  platformLinkRel,
  platformSurfaceLink,
} from '@/platform/workspace/utils/platformLink'
import { apiKeySchema } from '@/platform/auth/signin/signInSchema'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { productLink } from '@/platform/links/productLink'

const apiKeyDocsUrl = productLink(
  'https://docs.comfy.org/interface/user#logging-in-with-an-api-key',
  'api_key_sign_in',
)
const whitelistDocsUrl = productLink(
  'https://docs.comfy.org/tutorials/partner-nodes/overview#log-in-with-comfyui-account-api-key-on-non-whitelisted-websites',
  'api_key_sign_in',
)

const authStore = useAuthStore()
const apiKeyStore = useApiKeyAuthStore()
const loading = computed(() => authStore.loading)
const apiKeysUrl = computed(() =>
  platformSurfaceLink('/profile/api-keys', 'api-key-form'),
)

const { t } = useI18n()

const emit = defineEmits<{
  (e: 'back'): void
  (e: 'success'): void
}>()

const { handleSubmit } = useForm({
  validationSchema: apiKeySchema,
  initialValues: { apiKey: '' },
})

const onSubmit = handleSubmit(async ({ apiKey }) => {
  await apiKeyStore.storeApiKey(apiKey)
  emit('success')
})
</script>
