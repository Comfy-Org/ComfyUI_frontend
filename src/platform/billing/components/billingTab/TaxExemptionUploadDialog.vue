<template>
  <Dialog v-model:open="open">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent size="md" data-testid="tax-exemption-upload-dialog">
        <DialogHeader>
          <DialogTitle>{{ $t(`${k}.title`) }}</DialogTitle>
          <DialogClose :aria-label="$t('g.close')" />
        </DialogHeader>
        <div class="flex flex-col gap-3 px-4 py-2">
          <dl
            v-if="workspaceName"
            class="m-0 flex items-center justify-between gap-4 rounded-lg bg-secondary px-3 py-2 text-sm"
          >
            <dt class="text-muted-foreground">
              {{ $t(`${k}.billingAccount`) }}
            </dt>
            <dd class="m-0 truncate">{{ workspaceName }}</dd>
          </dl>
          <dl
            v-if="legalName"
            class="m-0 flex items-center justify-between gap-4 rounded-lg bg-secondary px-3 py-2 text-sm"
          >
            <dt class="text-muted-foreground">
              {{ $t(`${k}.legalName`) }}
            </dt>
            <dd class="m-0 truncate">{{ legalName }}</dd>
          </dl>
          <label
            :class="
              cn(
                'flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground',
                dragging && 'border-primary bg-primary/10',
              )
            "
            @dragover.prevent="dragging = true"
            @dragleave="dragging = false"
            @drop.prevent="drop"
          >
            <i class="icon-[lucide--upload]" aria-hidden="true" />
            <span>
              {{ $t(`${k}.dropOr`) }}
              <span class="text-foreground underline">
                {{ $t(`${k}.chooseFile`) }}
              </span>
            </span>
            <input
              type="file"
              accept="application/pdf"
              class="sr-only"
              data-testid="tax-exemption-file-input"
              :disabled="phase.kind === 'uploading'"
              @change="choose"
            />
          </label>
          <div
            v-if="phase.kind !== 'empty'"
            class="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm"
          >
            <i class="icon-[lucide--file]" aria-hidden="true" />
            <span class="min-w-0 truncate">{{ phase.file.name }}</span>
            <span class="shrink-0 text-muted-foreground">
              {{ $t(`${k}.fileSize`, { size: kilobytes(phase.file) }) }}
            </span>
            <Button
              v-if="phase.kind === 'failed' && !FILE_FAILURE[phase.reason]"
              variant="secondary"
              size="sm"
              class="ml-auto shrink-0"
              @click="send"
            >
              {{ $t(`${k}.tryAgain`) }}
            </Button>
            <span
              v-else-if="phase.kind === 'ready'"
              class="ml-auto shrink-0 text-muted-foreground"
            >
              {{ $t(`${k}.ready`) }}
            </span>
          </div>
          <p
            v-if="phase.kind === 'failed'"
            role="alert"
            class="m-0 text-sm text-destructive"
          >
            {{
              $t(
                FILE_FAILURE[phase.reason] ??
                  'workspacePanel.billingTab.taxExemption.dialog.failed',
              )
            }}
          </p>
          <DialogDescription class="m-0">
            {{ $t(`${k}.description`) }}
          </DialogDescription>
        </div>
        <DialogFooter>
          <Button variant="secondary" size="md" @click="open = false">
            {{ $t(`${k}.cancel`) }}
          </Button>
          <Button
            variant="primary"
            size="md"
            :disabled="phase.kind === 'empty' || phase.kind === 'failed'"
            :loading="phase.kind === 'uploading'"
            @click="send"
          >
            {{ $t(`${k}.send`) }}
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
import type { TaxExemptionUploadFailure } from '@comfyorg/telemetry/types'
import { ref, shallowRef, watch } from 'vue'

type UploadPhase =
  | { kind: 'empty' }
  | { kind: 'ready' | 'uploading'; file: File }
  | { kind: 'failed'; file: File; reason: TaxExemptionUploadFailure }

const k = 'workspacePanel.billingTab.taxExemption.dialog'

const open = defineModel<boolean>('open', { required: true })
const { workspaceName, legalName, upload } = defineProps<{
  workspaceName: string | null
  legalName: string | null
  upload: (
    file: File,
  ) => Promise<'submitted' | 'refreshed' | TaxExemptionUploadFailure>
}>()

const FILE_FAILURE: Partial<Record<TaxExemptionUploadFailure, string>> = {
  too_large: 'workspacePanel.billingTab.taxExemption.dialog.tooLarge',
  wrong_type: 'workspacePanel.billingTab.taxExemption.dialog.wrongType',
  invalid_pdf: 'workspacePanel.billingTab.taxExemption.dialog.invalidPdf',
}

const phase = shallowRef<UploadPhase>({ kind: 'empty' })
const dragging = ref(false)

let session = 0

watch(open, (isOpen) => {
  session++
  if (isOpen) phase.value = { kind: 'empty' }
})

function kilobytes(file: File): number {
  return Math.max(1, Math.round(file.size / 1024))
}

function pick(file: File | undefined) {
  if (!file || phase.value.kind === 'uploading') return
  phase.value =
    file.type === 'application/pdf'
      ? { kind: 'ready', file }
      : { kind: 'failed', file, reason: 'wrong_type' }
}

function choose(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  pick(input.files?.[0])
  input.value = ''
}

function drop(event: DragEvent) {
  dragging.value = false
  pick(event.dataTransfer?.files[0])
}

async function send() {
  const current = phase.value
  if (current.kind !== 'ready' && current.kind !== 'failed') return
  phase.value = { kind: 'uploading', file: current.file }
  const sending = session
  const outcome = await upload(current.file)
  if (sending !== session) return
  if (outcome === 'submitted' || outcome === 'refreshed') {
    open.value = false
    return
  }
  phase.value = { kind: 'failed', file: current.file, reason: outcome }
}
</script>
