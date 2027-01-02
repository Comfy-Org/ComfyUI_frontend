<script setup lang="ts">
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuSub from '@comfyorg/design-system/menu/MenuSub'
import MenuSubContent from '@comfyorg/design-system/menu/MenuSubContent'
import MenuSubTrigger from '@comfyorg/design-system/menu/MenuSubTrigger'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  BuiltinSkillCatalogStatus,
  SkillCatalogStatus,
} from '@/platform/skills/composables/useSkillCatalogStatus'
import type { SkillReferenceMetadata } from '@/workbench/extensions/agent/types/skillReference'

import ComposerSkillsMenuBody from './ComposerSkillsMenuBody.vue'

const {
  skills,
  status,
  statusMessage,
  comfySkills = [],
  comfyStatus,
  comfyStatusMessage,
} = defineProps<{
  skills: SkillReferenceMetadata[]
  status?: SkillCatalogStatus
  statusMessage?: string
  comfySkills?: SkillReferenceMetadata[]
  comfyStatus?: BuiltinSkillCatalogStatus
  comfyStatusMessage?: string
}>()
const emit = defineEmits<{
  opened: []
  pick: [skill: SkillReferenceMetadata]
  retry: []
  retryComfy: []
  manage: []
}>()
const { t } = useI18n()
const open = ref(false)
watch(open, (isOpen) => {
  if (isOpen) emit('opened')
})
</script>

<template>
  <MenuSub v-model:open="open">
    <MenuSubTrigger class="cursor-pointer">
      <i aria-hidden="true" class="icon-[lucide--book-open-text]" />
      <span class="flex-1 text-left whitespace-nowrap">
        {{ t('agent.skills') }}
      </span>
      <i aria-hidden="true" class="icon-[lucide--chevron-right]" />
    </MenuSubTrigger>
    <MenuSubContent
      :side-offset="4"
      width="compact"
      max-height="compact"
      class="agent-scope flex flex-col overflow-hidden p-0"
    >
      <ComposerSkillsMenuBody
        :skills
        :status
        :status-message
        :comfy-skills
        :comfy-status
        :comfy-status-message
        @pick="emit('pick', $event)"
        @retry="emit('retry')"
        @retry-comfy="emit('retryComfy')"
        @manage="emit('manage')"
      >
        <template #prepend>
          <MenuItem class="cursor-pointer" @select.prevent="open = false">
            <i aria-hidden="true" class="icon-[lucide--chevron-left]" />
            <span>{{ t('g.back') }}</span>
          </MenuItem>
        </template>
      </ComposerSkillsMenuBody>
    </MenuSubContent>
  </MenuSub>
</template>
