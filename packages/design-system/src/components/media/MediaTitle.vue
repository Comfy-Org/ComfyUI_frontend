<template>
  <p
    data-slot="media-title"
    class="m-0 line-clamp-2 text-sm/tight break-all text-foreground"
    :title="fileName"
  >
    {{ fileName }}
  </p>
</template>

<script setup lang="ts">
defineProps<{
  fileName: string
}>()
</script>
