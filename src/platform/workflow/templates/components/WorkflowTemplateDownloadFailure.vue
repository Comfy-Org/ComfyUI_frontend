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

const offersAgent = computed(
  () => state.reason === 'error' && (agent?.canAsk.value ?? false)
)

const menuItems = computed<MenuItem[]>(() => [
  {
    key: 'ask-agent',
    label: t('templateWorkflows.detail.askAgentAboutFailure'),
    icon: 'icon-[lucide--astroid]',
    command: () => agent?.ask([{ name: rowName, reason: state.reason }])
  }
])

function named(key: string): string {
  return t(key, { model: rowName }, { escapeParameter: false })
}
</script>

<template>
  <span class="col-start-3 row-start-1 flex shrink-0 items-center gap-2">
    <span class="text-xs text-destructive">
      {{
        t(
          state.reason === 'cancelled'
            ? 'templateWorkflows.detail.cancelledShort'
            : 'templateWorkflows.detail.failedShort'
        )
      }}
    </span>
    <Button
      variant="secondary"
      size="sm"
      :aria-label="named('templateWorkflows.detail.retryDownloadNamed')"
      @click="emit('retry')"
    >
      {{ t('templateWorkflows.detail.retryDownload') }}
    </Button>
    <Menu v-if="offersAgent" :items="menuItems" align="end">
      <template #trigger>
        <Button
          variant="muted-textonly"
          size="icon-sm"
          :aria-label="named('templateWorkflows.detail.moreFailureOptions')"
        >
          <i aria-hidden="true" class="icon-[lucide--ellipsis]" />
        </Button>
      </template>
    </Menu>
  </span>
</template>
