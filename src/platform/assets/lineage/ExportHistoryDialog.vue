<template>
  <Button
    variant="secondary"
    class="h-9 bg-white/7 text-sm text-white hover:bg-white/11"
    @click="phase = 'asking'"
  >
    <i class="icon-[lucide--download]" />
    {{ t('assetLineage.export.title') }}
  </Button>
  <Dialog :open="phase !== 'closed'" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{{ t('assetLineage.export.title') }}</DialogTitle>
          <DialogClose :aria-label="t('g.close')" />
        </DialogHeader>
        <div class="flex flex-col gap-4 px-4 py-2 text-sm">
          <DialogDescription class="m-0">
            {{ t('assetLineage.export.description') }}
          </DialogDescription>
          <section
            v-for="list in contents"
            :key="list.id"
            class="flex flex-col gap-2"
          >
            <h3 :id="list.id" class="m-0 flex items-center gap-4 font-medium">
              <i :class="cn('size-5', list.icon)" aria-hidden="true" />
              {{ list.heading }}
            </h3>
            <ul
              :aria-labelledby="list.id"
              class="m-0 flex list-disc flex-col gap-1.5 ps-9"
            >
              <li v-for="item in list.items" :key="item">{{ item }}</li>
            </ul>
          </section>
        </div>
        <DialogFooter>
          <Button variant="textonly" @click="close">
            {{ t('g.cancel') }}
          </Button>
          <Button
            variant="inverted"
            :loading="phase === 'exporting'"
            @click="start"
          >
            {{ t('assetLineage.export.title') }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogPortal>
  </Dialog>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogDescription from '@comfyorg/design-system/dialog/DialogDescription'
import DialogFooter from '@comfyorg/design-system/dialog/DialogFooter'
import DialogHeader from '@comfyorg/design-system/dialog/DialogHeader'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, onScopeDispose, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { exportHistory } from '@/platform/assets/lineage/exportHistory'
import { trackLineageExportEnded } from '@/platform/assets/lineage/lineageTelemetry'
import { retryWaitText } from '@/platform/assets/lineage/retryWaitText'
import { createToastId } from '@/types/toastId'

const { assetId } = defineProps<{ assetId: string }>()

const { t } = useI18n()
const toast = useToast()
const toastId = createToastId()

const phase = ref<'closed' | 'asking' | 'exporting'>('closed')
let request = new AbortController()

const includedId = useId()
const excludedId = useId()

const contents = computed(() => [
  {
    id: includedId,
    icon: 'icon-[lucide--check] text-success',
    heading: t('assetLineage.export.included'),
    items: [
      t('assetLineage.export.steps'),
      t('assetLineage.export.workflows'),
      t('assetLineage.export.ids'),
      t('assetLineage.export.people'),
    ],
  },
  {
    id: excludedId,
    icon: 'icon-[lucide--x] text-destructive',
    heading: t('assetLineage.export.excluded'),
    items: [t('assetLineage.export.prompts')],
  },
])

function close() {
  request.abort()
  phase.value = 'closed'
}

function onOpenChange(open: boolean) {
  if (!open) close()
}

function failureMessage(outcome: Awaited<ReturnType<typeof exportHistory>>) {
  if (outcome.status !== 'limited') return t('assetLineage.export.failed')
  const limit = t('assetLineage.export.limited')
  if (outcome.retryAfterSeconds <= 0) return limit
  return `${limit} ${retryWaitText(outcome.retryAfterSeconds)}`
}

async function start() {
  request = new AbortController()
  phase.value = 'exporting'
  const outcome = await exportHistory(assetId, request.signal)
  if (outcome.status === 'canceled') return
  trackLineageExportEnded(outcome.status)
  if (outcome.status === 'failed' || outcome.status === 'limited') {
    phase.value = 'asking'
    toast.error(failureMessage(outcome), { id: toastId })
    return
  }
  phase.value = 'closed'
  toast.success(t('assetLineage.export.downloaded'), {
    id: toastId,
    duration: 3000,
  })
}

onScopeDispose(() => request.abort())
</script>
