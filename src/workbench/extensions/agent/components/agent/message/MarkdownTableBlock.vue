<script setup lang="ts">
import { refAutoReset, useResizeObserver } from '@vueuse/core'
import { nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import SanitizedHtml from '@comfyorg/design-system/common/SanitizedHtml'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogHeader from '@comfyorg/design-system/dialog/DialogHeader'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { tablesToTsv } from '@/workbench/extensions/agent/utils/tableText'

const { html, proseClass } = defineProps<{
  html: string
  proseClass: string
}>()

const { t } = useI18n()
const { copyToClipboard } = useCopyToClipboard()
const copied = refAutoReset(false, 2000)

const block = useTemplateRef('block')
const wide = ref(false)
const expanded = ref(false)

function tables(): HTMLTableElement[] {
  return Array.from(block.value?.querySelectorAll('table') ?? [])
}

function measure(): void {
  const regions = block.value?.querySelectorAll<HTMLElement>(
    '.agent-markdown-table-scroll'
  )
  wide.value = Array.from(regions ?? []).some(
    (region) => region.scrollWidth > region.clientWidth
  )
}

useResizeObserver(block, measure)
watch(
  () => html,
  () => void nextTick(measure),
  { immediate: true }
)

async function copyTables(): Promise<void> {
  copied.value = false
  copied.value = await copyToClipboard(tablesToTsv(tables()), {
    toastOnSuccess: false
  })
}

// The Expand button is not a registered dialog trigger, so Reka cannot
// return focus to it on close; do it here for keyboard users.
function restoreExpandFocus(event: Event): void {
  const button = block.value?.querySelector<HTMLElement>('[data-table-expand]')
  if (!button) return
  event.preventDefault()
  button.focus()
}
</script>

<template>
  <div ref="block" data-testid="agent-markdown-table-block">
    <div v-if="wide" class="-mb-1 flex justify-end gap-1 pt-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="gap-1"
        :aria-label="t('agent.copyTable')"
        @click="copyTables"
      >
        <i
          aria-hidden="true"
          :class="
            cn(
              'size-3.5',
              copied ? 'icon-[lucide--check]' : 'icon-[lucide--copy]'
            )
          "
        />
        {{ copied ? t('agent.copied') : t('agent.copy') }}
      </Button>
      <Button
        data-table-expand
        type="button"
        variant="outline"
        size="sm"
        class="gap-1"
        :aria-label="t('agent.expandTable')"
        @click="expanded = true"
      >
        <i aria-hidden="true" class="icon-[lucide--maximize-2] size-3.5" />
        {{ t('g.expand') }}
      </Button>
    </div>
    <SanitizedHtml class="contents" :html="html" />
    <Dialog v-model:open="expanded">
      <DialogPortal>
        <DialogOverlay />
        <DialogContent
          size="fit"
          :aria-describedby="undefined"
          @close-auto-focus="restoreExpandFocus"
        >
          <DialogHeader class="border-b pb-3">
            <DialogTitle>{{ t('agent.table') }}</DialogTitle>
            <div class="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="gap-1"
                :aria-label="t('agent.copyTable')"
                @click="copyTables"
              >
                <i
                  aria-hidden="true"
                  :class="
                    cn(
                      'size-3.5',
                      copied ? 'icon-[lucide--check]' : 'icon-[lucide--copy]'
                    )
                  "
                />
                {{ copied ? t('agent.copied') : t('agent.copy') }}
              </Button>
              <DialogClose>
                <Button
                  type="button"
                  size="icon"
                  variant="muted-textonly"
                  :aria-label="t('g.close')"
                >
                  <i aria-hidden="true" class="icon-[lucide--x]" />
                </Button>
              </DialogClose>
            </div>
          </DialogHeader>
          <div
            data-testid="agent-expanded-table"
            :class="
              cn(
                proseClass,
                'min-h-0 overflow-auto px-4 pb-4 [&_table]:w-max [&_table]:min-w-full'
              )
            "
          >
            <SanitizedHtml :html="html" />
          </div>
        </DialogContent>
      </DialogPortal>
    </Dialog>
  </div>
</template>
