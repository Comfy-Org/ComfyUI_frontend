<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import { TemplateDownloadAgentKey } from '@/platform/workflow/templates/utils/templateDownloadAgent'
import type { TemplateModelDownloadState } from '@/platform/workflow/templates/utils/templateModelDownloadState'

const { state, rowId, rowName } = defineProps<{
  state: Extract<TemplateModelDownloadState, { status: 'failed' }>
  rowId: string
  rowName: string
}>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
const agent = inject(TemplateDownloadAgentKey, null)

const offersAgent = computed(
  () => state.reason === 'error' && (agent?.canAsk.value ?? false),
)

const menuItems = computed<MenuItem[]>(() => [
  {
    key: 'ask-agent',
    label: t('templateWorkflows.detail.askAgentAboutFailure'),
    icon: 'icon-[lucide--astroid]',
    command: () =>
      agent?.ask([{ id: rowId, name: rowName, reason: state.reason }]),
  },
])

function named(key: string): string {
  return t(key, { model: rowName }, { escapeParameter: false })
}
</script>

<template>
  <span class="col-start-3 row-start-1 flex shrink-0 items-center gap-2">
    <span
      v-if="state.reason === 'cancelled'"
      class="text-xs text-muted-foreground"
    >
      {{ t('templateWorkflows.detail.cancelledShort') }}
    </span>
    <Tooltip v-else>
      <TooltipTrigger as-child>
        <span
          role="img"
          tabindex="0"
          :aria-label="t('templateWorkflows.detail.downloadFailedStatus')"
          class="flex items-center rounded-sm text-destructive focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <i aria-hidden="true" class="icon-[lucide--circle-alert]" />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {{ t('templateWorkflows.detail.downloadFailedReason') }}
      </TooltipContent>
    </Tooltip>
    <Button
      variant="secondary"
      size="md"
      :aria-label="named('templateWorkflows.detail.retryDownloadNamed')"
      @click="emit('retry')"
    >
      {{ t('templateWorkflows.detail.retryDownload') }}
    </Button>
    <Menu v-if="offersAgent" :items="menuItems" align="end">
      <template #trigger>
        <Button
          variant="muted-textonly"
          size="icon"
          :aria-label="named('templateWorkflows.detail.moreFailureOptions')"
        >
          <i aria-hidden="true" class="icon-[lucide--ellipsis]" />
        </Button>
      </template>
    </Menu>
  </span>
</template>
