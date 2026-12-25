<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent
        surface="none"
        size="fit"
        data-testid="job-details-dialog"
        class="max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-h-[85dvh] max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:overflow-y-auto"
      >
        <VisuallyHidden>
          <DialogTitle>{{ t('queue.jobDetails.header') }}</DialogTitle>
        </VisuallyHidden>
        <DialogClose>
          <Button
            variant="muted-textonly"
            size="icon"
            :aria-label="t('g.close')"
            class="absolute top-2 right-2 z-1"
          >
            <i class="icon-[lucide--x]" />
          </Button>
        </DialogClose>
        <JobDetailsPopover
          v-if="jobId"
          :job-id="jobId"
          :workflow-id="workflowId"
          class="max-sm:w-full max-sm:min-w-0 max-sm:rounded-b-none max-sm:border-0 max-sm:pb-[env(safe-area-inset-bottom)] max-sm:shadow-none"
        />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import { DialogRoot, DialogTitle, VisuallyHidden } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import JobDetailsPopover from '@/platform/queue/components/job/JobDetailsPopover.vue'

defineProps<{
  open: boolean
  jobId?: string
  workflowId?: string
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

const { t } = useI18n()
</script>
