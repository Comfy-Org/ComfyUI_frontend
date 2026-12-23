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
          <DialogDescription :class="NOTE">
            <i class="mt-0.5 icon-[lucide--info]" aria-hidden="true" />
            {{ t('assetLineage.export.description') }}
          </DialogDescription>
          <section class="flex flex-col gap-2">
            <h3 class="m-0 text-sm font-medium">
              {{ t('assetLineage.export.included') }}
            </h3>
            <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
              <li
                v-for="item in included"
                :key="item"
                class="flex items-center gap-2"
              >
                <i
                  class="icon-[lucide--check] text-muted-foreground"
                  aria-hidden="true"
                />
                {{ item }}
              </li>
            </ul>
          </section>
          <p :class="NOTE">
            <i class="mt-0.5 icon-[lucide--info]" aria-hidden="true" />
            {{ t('assetLineage.export.noPrompts') }}
          </p>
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
import { computed, onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { exportHistory } from '@/platform/assets/lineage/exportHistory'
import { trackLineageExportEnded } from '@/platform/assets/lineage/lineageTelemetry'
import { retryWaitText } from '@/platform/assets/lineage/retryWaitText'
import { createToastId } from '@/types/toastId'

const NOTE =
  'm-0 flex gap-2 rounded-lg border bg-secondary/50 px-3 py-2 text-xs/5 text-muted-foreground'

const { assetId } = defineProps<{ assetId: string }>()

const { t } = useI18n()
const toast = useToast()
const toastId = createToastId()

const phase = ref<'closed' | 'asking' | 'exporting'>('closed')
let request = new AbortController()

const included = computed(() => [
  t('assetLineage.export.steps'),
  t('assetLineage.export.workflows'),
  t('assetLineage.export.files'),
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
