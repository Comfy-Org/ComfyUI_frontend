<script setup lang="ts">
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogDescription from '@comfyorg/design-system/dialog/DialogDescription'
import DialogHeader from '@comfyorg/design-system/dialog/DialogHeader'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'

import { onRekaEscapeKeyDown } from '@/components/dialog/dialogDismissGuards'

const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <Dialog v-model:open="open">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent
        size="lg"
        class="max-h-[90dvh] overflow-auto"
        @escape-key-down="onRekaEscapeKeyDown({}, $event)"
        @keydown="$event.key !== 'Escape' && $event.stopPropagation()"
      >
        <DialogHeader>
          <DialogTitle>{{ $t('promptComposition.title') }}</DialogTitle>
          <DialogClose :aria-label="$t('promptComposition.close')" />
        </DialogHeader>
        <DialogDescription class="sr-only">{{
          $t('promptComposition.insertHelp')
        }}</DialogDescription>
        <slot />
      </DialogContent>
    </DialogPortal>
  </Dialog>
</template>
