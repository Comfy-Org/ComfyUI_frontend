<template>
  <section
    v-if="account"
    class="flex items-center gap-3 rounded-lg bg-ink-400 p-3"
    :aria-label="t('oauth.consent.signedInAs')"
  >
    <UserAvatar
      :label="t('auth.login.userAvatar')"
      :photo-url="account.photoUrl"
      class="shrink-0"
    />
    <div class="flex min-w-0 flex-1 flex-col">
      <span v-if="account.displayName" class="truncate text-sm text-foreground">
        {{ account.displayName }}
      </span>
      <span class="truncate text-xs text-muted-foreground">
        {{ account.email }}
      </span>
    </div>
    <div v-if="canSwitch" class="flex shrink-0 flex-col items-end">
      <span class="text-xs text-muted-foreground">
        {{ t('oauth.consent.notYou') }}
      </span>
      <Button
        variant="textonly"
        size="sm"
        :loading="switching"
        :disabled="disabled"
        @click="emit('switch')"
      >
        {{ t('oauth.consent.switchAccount') }}
      </Button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import UserAvatar from '@comfyorg/design-system/common/UserAvatar'

export type OAuthConsentAccount = {
  email: string
  displayName?: string
  photoUrl?: string | null
}

const { account, canSwitch, switching, disabled } = defineProps<{
  /** Renders nothing when null, so callers need no guard. */
  account: OAuthConsentAccount | null
  canSwitch: boolean
  switching: boolean
  disabled: boolean
}>()

const emit = defineEmits<{ switch: [] }>()

const { t } = useI18n()
</script>
