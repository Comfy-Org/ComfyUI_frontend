<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { DialogClose } from 'reka-ui'
</script>

<template>
  <DialogClose as-child>
    <slot>
      <Button data-slot="dialog-close" size="icon" variant="muted-textonly">
        <i class="icon-[lucide--x]" />
      </Button>
    </slot>
  </DialogClose>
</template>
