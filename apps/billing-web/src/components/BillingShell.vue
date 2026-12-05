<script setup lang="ts">
import { onUnmounted } from 'vue'

import { provideBillingClient } from '@comfyorg/account-ui/billing'

import { provideAutoTopUpSettings } from '@/session/autoTopUpSettings'
import { createModeBillingClient } from '@/session/billingWebAuth'
import { disposeBillingWebClient } from '@/session/billingWebClient'
import { provideWorkspaceInvites } from '@/session/workspaceInvites'

const client = createModeBillingClient()

provideBillingClient(client)
provideWorkspaceInvites(client.invites)
provideAutoTopUpSettings(client.autoTopUp)
onUnmounted(() => disposeBillingWebClient(client))
</script>

<template>
  <slot />
</template>
