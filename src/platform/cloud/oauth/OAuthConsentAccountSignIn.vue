<template>
  <section class="flex flex-col gap-8">
    <header class="flex flex-col items-center gap-4 text-center">
      <OAuthConsentAppIcons :client-icon-src="clientIconSrc" />
      <div class="flex flex-col items-center gap-2">
        <h1 class="m-0 text-2xl/tight font-semibold text-foreground">
          {{ t('oauth.consent.accountSignInTitle', { client: clientName }) }}
        </h1>
        <p class="m-0 text-sm text-muted-foreground">
          {{ t('oauth.consent.accountSignInNotice', { client: clientName }) }}
        </p>
      </div>
    </header>

    <OAuthConsentAccountRow
      :account
      :can-switch="canSwitch"
      :switching
      :disabled="submitting || switching"
      @switch="emit('switch')"
    />

    <p
      v-show="errorMessage"
      role="alert"
      class="m-0 rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive"
    >
      {{ errorMessage }}
    </p>

    <Button
      variant="secondary"
      size="lg"
      class="w-full bg-ink-500 hover:bg-ink-400"
      :loading="submitting"
      :disabled="submitting || switching"
      @click="emit('continue')"
    >
      {{ t('oauth.consent.allow') }}
    </Button>
  </section>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import OAuthConsentAccountRow from '@/platform/cloud/oauth/OAuthConsentAccountRow.vue'
import type { OAuthConsentAccount } from '@/platform/cloud/oauth/OAuthConsentAccountRow.vue'
import OAuthConsentAppIcons from '@/platform/cloud/oauth/OAuthConsentAppIcons.vue'

/**
 * The consent page for a sign-in Cloud marks as covering the whole account
 * (`account_sign_in`): the app, the account and one Continue button. The click
 * stays; it is the only sign that the user started the sign-in.
 */
const {
  clientName,
  clientIconSrc,
  account,
  canSwitch,
  submitting,
  switching,
  errorMessage,
} = defineProps<{
  clientName: string
  clientIconSrc?: string
  account: OAuthConsentAccount | null
  canSwitch: boolean
  submitting: boolean
  switching: boolean
  errorMessage: string
}>()

const emit = defineEmits<{ continue: []; switch: [] }>()

const { t } = useI18n()
</script>
