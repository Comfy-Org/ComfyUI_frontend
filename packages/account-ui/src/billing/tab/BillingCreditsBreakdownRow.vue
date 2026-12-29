<template>
  <div class="flex items-start justify-between gap-2 text-sm">
    <span class="text-muted-foreground">{{ label }}</span>
    <div
      v-if="loading"
      class="h-3 w-10 animate-pulse rounded-sm bg-secondary"
    />
    <span
      v-else
      class="font-semibold text-foreground tabular-nums"
      :data-testid="valueTestId"
    >
      {{ value }}
    </span>
  </div>
</template>

<script setup lang="ts">
const {
  label,
  value,
  valueTestId,
  loading = false,
} = defineProps<{
  label: string
  value: string
  valueTestId: string
  loading?: boolean
}>()
</script>
