<template>
  <div class="flex items-center gap-3 p-1 text-xs">
    <span
      class="flex size-9 shrink-0 items-center justify-center rounded-md bg-white/6 text-white/70"
    >
      <i class="icon-[lucide--circle-dashed]" aria-hidden="true" />
    </span>
    <span class="min-w-0 flex-1 truncate">{{ label }}</span>
    <span v-if="detail" class="shrink-0 text-white/70">{{ detail }}</span>
  </div>
</template>

<script setup lang="ts">
const { label, detail } = defineProps<{ label: string; detail?: string }>()
</script>
