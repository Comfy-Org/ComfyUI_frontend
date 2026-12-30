<template>
  <div class="flex items-center gap-4">
    <img
      v-if="clientIconSrc"
      :src="clientIconSrc"
      alt=""
      class="size-14"
      aria-hidden="true"
      data-testid="client-icon"
    />
    <div
      v-else
      class="flex size-14 items-center justify-center rounded-2xl bg-white"
    >
      <i
        class="icon-[lucide--app-window] size-8 text-black"
        aria-hidden="true"
        data-testid="client-icon"
      />
    </div>
    <i
      class="icon-[lucide--arrow-left-right] size-6 text-muted-foreground"
      aria-hidden="true"
    />
    <div
      class="flex size-14 items-center justify-center rounded-2xl bg-plum-600"
    >
      <i class="icon-[comfy--comfy-c] size-8 text-white" aria-hidden="true" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * clientIconSrc is already clipped to its own rounded-squircle shape with a
 * transparent surround (see oauthApi.ts firstPartyClientIcon), so it's
 * rendered as-is — no extra bg/rounding tile, or it'd double up.
 */
defineProps<{
  clientIconSrc?: string
}>()
</script>
