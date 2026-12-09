<template>
  <NoticeSection
    v-if="groups.length > 0"
    v-model:collapse="collapse"
    data-testid="deprecated-nodes-group"
    :title="t('nodeReplacement.deprecatedNodesTitle')"
    :count="groups.length"
    :message="t('nodeReplacement.deprecatedNodesMessage')"
  >
    <template #buttons>
      <Button
        :tooltip="t('nodeReplacement.replaceAllWarning')"
        variant="secondary"
        size="sm"
        @click="replaceAllGroups(groups)"
      >
        {{ t('nodeReplacement.replaceAll') }}
      </Button>
    </template>
    <SwapNodesCard
      :swap-node-groups="groups"
      :highlighted-node-ids
      @locate-node="emit('locate-node', $event)"
      @replace="replaceGroup"
    />
  </NoticeSection>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import NoticeSection from '@/platform/workflowErrors/nodeReplacement/components/NoticeSection.vue'
import SwapNodesCard from '@/platform/workflowErrors/nodeReplacement/components/SwapNodesCard.vue'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import type { SwapNodeGroup } from '@/platform/workflowErrors/panel/useErrorGroups'

const { groups } = defineProps<{
  groups: SwapNodeGroup[]
  highlightedNodeIds?: Set<string>
}>()

const collapse = defineModel<boolean>('collapse', { default: false })

const emit = defineEmits<{
  'locate-node': [nodeId: string]
}>()

const { t } = useI18n()
const { replaceGroup, replaceAllGroups } = useNodeReplacement()
</script>
