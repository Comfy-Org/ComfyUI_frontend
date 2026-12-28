<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { SummaryLedger } from '@/checkout/summaryLedger'
import LedgerRows from '@/components/fullPage/summary/LedgerRows.vue'

const { ledger } = defineProps<{ ledger: SummaryLedger }>()

const { t } = useI18n()
</script>

<template>
  <div class="mt-16 flex flex-col gap-2 text-muted-foreground">
    <p class="m-0 text-sm">{{ ledger.eyebrow }}</p>
    <p
      class="m-0 flex items-baseline gap-1.5 text-2xl font-semibold text-foreground tabular-nums"
    >
      <i
        v-if="ledger.headline.icon"
        class="icon-[lucide--coins] size-5 self-center text-muted-foreground"
        aria-hidden="true"
      />
      {{ ledger.headline.amount }}
      <span class="text-base font-normal">
        {{ ledger.headline.currency }}
        <template v-if="ledger.headline.rate">
          {{ ledger.headline.rate }}
        </template>
      </span>
    </p>
    <p v-if="ledger.credits" class="m-0 flex items-start gap-1.5 text-base">
      <i class="mt-1 icon-[lucide--coins]" aria-hidden="true" />
      <span>
        <span class="tabular-nums">{{ ledger.credits.count }}</span>
        {{ ledger.credits.qualifier }}
      </span>
    </p>
  </div>

  <LedgerRows :ledger />
  <div
    v-if="ledger.tax !== undefined"
    class="flex items-baseline justify-between gap-4 pt-4 text-sm text-muted-foreground"
  >
    <span>{{ t('checkout.fullPage.summary.tax') }}</span>
    <span class="tabular-nums">{{ ledger.tax }}</span>
  </div>

  <div class="pt-4 empty:hidden">
    <slot />
  </div>

  <hr class="mt-6 mb-0" />
  <div
    class="flex items-center justify-between gap-4 pt-6 text-base font-semibold text-foreground"
  >
    <span>
      {{ t('checkout.totalDueToday') }}
    </span>
    <span class="tabular-nums">
      {{ ledger.total }}
    </span>
  </div>
  <ul
    v-if="ledger.trailing.length > 0"
    class="m-0 mt-3 flex list-none flex-col gap-1 p-0"
  >
    <li
      v-for="line in ledger.trailing"
      :key="line"
      class="text-xs text-muted-foreground"
    >
      {{ line }}
    </li>
  </ul>
</template>
