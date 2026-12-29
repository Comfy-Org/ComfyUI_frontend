<template>
  <Dialog :open @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{{ t('assetLineage.export.title') }}</DialogTitle>
          <DialogClose :aria-label="t('g.close')" />
        </DialogHeader>
        <div class="flex flex-col gap-4 px-4 py-2 text-sm">
          <DialogDescription class="m-0">
            <Skeleton v-if="fileCount === undefined" class="h-5 w-full" />
            <template v-else>{{ intro }}</template>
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
          <p v-if="extraFiles > 0" role="alert" class="m-0 text-destructive">
            {{ t('assetLineage.export.tooMany', { max, count: extraFiles }) }}
          </p>
        </div>
        <DialogFooter>
          <Button variant="textonly" @click="emit('close')">
            {{ t('g.cancel') }}
          </Button>
          <Button
            variant="inverted"
            :loading="exporting || fileCount === undefined"
            :disabled="extraFiles > 0"
            @click="emit('confirm')"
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
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { MAX_HISTORY_EXPORT_FILES as max } from '@/platform/assets/lineage/exportHistory'

const { open, exporting, fileCount } = defineProps<{
  open: boolean
  exporting: boolean
  fileCount?: number
}>()

const emit = defineEmits<{ confirm: []; close: [] }>()

const { t } = useI18n()

const extraFiles = computed(() => (fileCount ?? 0) - max)
const intro = computed(() =>
  fileCount === 1
    ? t('assetLineage.export.description')
    : t('assetLineage.export.descriptionMany', { count: fileCount }),
)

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

function onOpenChange(isOpen: boolean) {
  if (!isOpen) emit('close')
}
</script>
