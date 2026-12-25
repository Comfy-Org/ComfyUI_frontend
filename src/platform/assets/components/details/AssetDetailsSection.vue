<template>
  <section class="flex flex-col gap-2.5 px-5 py-3.5" :aria-label="title">
    <template v-if="flags.lineagePanelEnabled">
      <h3 class="m-0 text-sm font-medium">{{ title }}</h3>
      <div
        class="flex flex-col gap-2.5 rounded-lg border border-white/8 bg-white/4 p-4"
        data-testid="asset-details-card"
      >
        <slot />
      </div>
    </template>
    <template v-else>
      <h3
        class="m-0 text-xs font-medium tracking-wider text-white/70 uppercase"
      >
        {{ title }}
      </h3>
      <slot />
    </template>
  </section>
</template>

<script setup lang="ts">
import { useFeatureFlags } from '@/composables/useFeatureFlags'

const { title } = defineProps<{ title: string }>()

const { flags } = useFeatureFlags()
</script>
