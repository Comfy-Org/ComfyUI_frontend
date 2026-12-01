<script setup lang="ts">
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { TemplateDownloadAgentKey } from '@/platform/workflow/templates/utils/templateDownloadAgent'
import type { TemplateModelDownloadState } from '@/platform/workflow/templates/utils/templateModelDownloadState'

const { state, rowName } = defineProps<{
  state: Extract<TemplateModelDownloadState, { status: 'failed' }>
  rowName: string
}>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
const agent = inject(TemplateDownloadAgentKey, null)

const cancelled = computed(() => state.reason === 'cancelled')
const failureLabel = computed(() =>
  t(
    cancelled.value
      ? 'templateWorkflows.detail.downloadCancelledNamed'
      : 'templateWorkflows.detail.downloadFailedNamed',
    { model: rowName },
    { escapeParameter: false }
  )
)

const menuItems = computed<MenuItem[]>(() => [
  {
    key: 'retry',
    label: t('templateWorkflows.detail.retryDownload'),
    icon: 'icon-[lucide--rotate-ccw]',
    command: () => emit('retry')
  },
  {
    key: 'ask-agent',
    label: t('templateWorkflows.detail.askAgentAboutFailure'),
    icon: 'icon-[lucide--astroid]',
    visible: () => agent?.canAsk.value ?? false,
    command: () => agent?.ask([{ name: rowName, reason: state.reason }])
  }
])
</script>

<template>
  <span role="status" class="sr-only">{{ failureLabel }}</span>
  <Menu :items="menuItems" align="end">
    <template #trigger>
      <Button
        :aria-label="failureLabel"
        :tooltip="
          t(
            cancelled
              ? 'templateWorkflows.detail.downloadCancelledOptions'
              : 'templateWorkflows.detail.downloadFailedOptions'
          )
        "
        variant="textonly"
        size="unset"
        class="col-start-3 row-start-1 size-8 shrink-0 p-1.5 text-destructive"
      >
        <i aria-hidden="true" class="icon-[lucide--circle-alert]" />
      </Button>
    </template>
  </Menu>
</template>
