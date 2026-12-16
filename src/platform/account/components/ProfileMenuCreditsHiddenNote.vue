<template>
  <p
    v-if="hasResolvedCapabilities && !canViewWorkspaceUsage"
    class="m-0 -mt-1 px-2 pb-1 pl-8 text-xs text-muted-foreground"
    data-testid="credits-hidden-note"
  >
    {{ $t('profileMenu.balanceHiddenFromMembers') }}
  </p>
</template>

<script setup lang="ts">
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'

const { canViewWorkspaceUsage, hasResolvedCapabilities } =
  useBillingCapabilities()
</script>
