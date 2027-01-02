<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import type { FailedTemplateDownload } from '@/platform/workflow/templates/utils/templateDownloadAgent'
import { TemplateDownloadAgentKey } from '@/platform/workflow/templates/utils/templateDownloadAgent'

const { failures } = defineProps<{
  failures: readonly FailedTemplateDownload[]
}>()
const emit = defineEmits<{ retryAll: [] }>()
const { t } = useI18n()
const agent = inject(TemplateDownloadAgentKey, null)

const single = computed(() => failures.length === 1)

const menuItems = computed<MenuItem[]>(() => [
  {
    key: 'retry-all',
    label: t(
      single.value
        ? 'templateWorkflows.detail.retryDownload'
        : 'templateWorkflows.detail.retryAllDownloads',
    ),
    icon: 'icon-[lucide--rotate-ccw]',
    command: () => emit('retryAll'),
  },
  {
    key: 'ask-agent',
    label: t(
      single.value
        ? 'templateWorkflows.detail.askAgentAboutFailure'
        : 'templateWorkflows.detail.askAgentAboutFailures',
    ),
    icon: 'icon-[lucide--astroid]',
    visible: () => agent?.canAsk.value ?? false,
    command: () => agent?.ask(failures),
  },
])
</script>

<template>
  <Menu :items="menuItems" align="end">
    <template #trigger>
      <Button variant="destructive-textonly" size="sm" class="font-normal">
        {{
          t(
            'templateWorkflows.detail.downloadsFailed',
            { count: failures.length },
            failures.length,
          )
        }}
        <i aria-hidden="true" class="icon-[lucide--circle-alert]" />
      </Button>
    </template>
  </Menu>
</template>
