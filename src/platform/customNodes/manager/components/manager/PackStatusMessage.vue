<template>
  <div class="flex items-center gap-2">
    <Message
      :severity="statusSeverity"
      class="w-fit rounded-xl px-2 py-0.5 text-xs wrap-break-word"
    >
      <i
        class="pi pi-circle-fill mr-1.5 text-[0.6rem]"
        :style="{ opacity: 0.8 }"
      />
      {{ $t(`manager.status.${statusLabel}`) }}
    </Message>
    <Tooltip v-if="isVersionVerified && statusLabel === 'active'">
      <TooltipTrigger as-child>
        <VerifiedIcon role="img" :aria-label="$t('manager.status.verified')" />
      </TooltipTrigger>
      <TooltipContent>{{
        $t('manager.status.verifiedTooltip')
      }}</TooltipContent>
    </Tooltip>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import VerifiedIcon from '@comfyorg/design-system/icon/VerifiedIcon'
import Message from '@comfyorg/design-system/message/Message'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import type { PackStatusType } from '@/platform/customNodes/manager/utils/packStatusPresentation'
import { resolvePackStatusPresentation } from '@/platform/customNodes/manager/utils/packStatusPresentation'

const {
  statusType,
  hasCompatibilityIssues,
  hasImportFailed,
  isVersionVerified = false,
} = defineProps<{
  statusType: PackStatusType
  hasCompatibilityIssues?: boolean
  hasImportFailed?: boolean
  isVersionVerified?: boolean
}>()

const presentation = computed(() =>
  resolvePackStatusPresentation({
    statusType,
    hasCompatibilityIssues,
    importFailed: hasImportFailed,
  }),
)

const statusLabel = computed(() => presentation.value.label)
const statusSeverity = computed(() => presentation.value.severity)
</script>
