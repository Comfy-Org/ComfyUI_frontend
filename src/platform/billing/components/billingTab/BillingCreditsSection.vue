<template>
  <template v-if="!hasResolvedCapabilities" />
  <template v-else-if="!canViewWorkspaceUsage">
    <div class="flex items-center justify-between gap-4">
      <h3 class="m-0 text-base font-medium text-foreground">
        {{ $t('workspacePanel.billingTab.credits.title') }}
      </h3>
      <Button
        v-if="usageHref"
        as="a"
        :href="usageHref"
        target="_blank"
        rel="noopener"
        variant="textonly"
        size="md"
        class="shrink-0 no-underline"
        @click="openUsage"
      >
        {{ $t('workspacePanel.billingTab.handoff.member.action') }}
        <i class="icon-[lucide--arrow-right]" aria-hidden="true" />
      </Button>
    </div>
    <p
      class="m-0 flex items-center gap-2 rounded-lg border border-border px-4 py-3 text-sm text-foreground"
      data-testid="billing-credits-hidden"
    >
      <i class="icon-[lucide--info] text-muted-foreground" aria-hidden="true" />
      {{ $t('workspacePanel.billingTab.credits.hiddenFromMembers') }}
    </p>
  </template>
  <slot v-else />
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { usePlatformBillingLink } from '@/platform/billing/composables/usePlatformHandoff'

const { canViewWorkspaceUsage, hasResolvedCapabilities } =
  useBillingCapabilities()

const { href: usageHref, open: openUsage } = usePlatformBillingLink(
  '/profile/usage',
  { target: 'usage' },
)
</script>
