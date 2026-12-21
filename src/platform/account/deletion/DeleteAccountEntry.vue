<template>
  <div v-if="isCloud && email">
    <Button
      variant="destructive-textonly"
      @click="showDeleteAccountDialog(email)"
    >
      <i class="icon-[lucide--trash-2]" />
      {{ $t('auth.deleteAccount.button') }}
    </Button>
  </div>
  <i18n-t
    v-else
    keypath="auth.deleteAccount.contactSupport"
    tag="p"
    class="text-sm text-muted-foreground"
  >
    <template #email>
      <a href="mailto:support@comfy.org" class="underline">support@comfy.org</a>
    </template>
  </i18n-t>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { useDeleteAccountDialog } from '@/platform/account/deletion/useDeleteAccountDialog'
import { isCloud } from '@/platform/distribution/types'

const { email } = defineProps<{ email?: string | null }>()

const { showDeleteAccountDialog } = useDeleteAccountDialog()
</script>
