<template>
  <template v-if="!hasResolvedCapabilities" />
  <template v-else-if="!canViewWorkspaceUsage">
    <h3 class="m-0 text-base font-medium text-foreground">
      {{ $t('workspacePanel.billingTab.credits.title') }}
    </h3>
    <p
      class="m-0 flex items-center gap-2 rounded-lg border border-border px-4 py-3 text-sm text-foreground"
      data-testid="billing-credits-hidden"
    >
      <i class="icon-[lucide--info] text-muted-foreground" />
      {{ $t('workspacePanel.billingTab.credits.hiddenFromMembers') }}
    </p>
  </template>
  <slot v-else />
</template>

<script setup lang="ts">
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'

const { canViewWorkspaceUsage, hasResolvedCapabilities } =
  useBillingCapabilities()
</script>
