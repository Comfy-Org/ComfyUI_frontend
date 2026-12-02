<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button.vue'
</script>

<template>
  <Button
    type="button"
    variant="secondary"
    size="unset"
    class="flex h-8 gap-1 rounded-lg px-2 font-normal whitespace-normal duration-100"
  >
    <slot />
    <i
      class="icon-[lucide--chevron-down] size-3 text-muted-foreground"
      aria-hidden="true"
    />
  </Button>
</template>
