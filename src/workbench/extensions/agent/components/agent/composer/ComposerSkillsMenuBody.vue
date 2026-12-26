<script setup lang="ts">
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuLabel from '@comfyorg/design-system/menu/MenuLabel'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { SKILL_CATALOG_STATUS_LABELS } from '@/platform/skills/composables/useSkillCatalogStatus'
import type {
  BuiltinSkillCatalogStatus,
  SkillCatalogStatus,
} from '@/platform/skills/composables/useSkillCatalogStatus'
import type { SkillReferenceMetadata } from '@/workbench/extensions/agent/types/skillReference'

import ComposerBuiltinSkillsGroup from './ComposerBuiltinSkillsGroup.vue'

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
  pick: [skill: SkillReferenceMetadata]
  retry: []
  retryComfy: []
  manage: []
}>()
const { t } = useI18n()
const userSkillsLabelId = useId()
const showUserGroup = computed(() => skills.length > 0 || status !== undefined)
const showComfyGroup = computed(
  () => comfySkills.length > 0 || comfyStatus !== undefined,
)
const userGroupAttrs = computed(() =>
  showComfyGroup.value
    ? { role: 'group', 'aria-labelledby': userSkillsLabelId }
    : { class: 'contents' },
)
const resolvedStatusMessage = computed(() =>
  status
    ? (statusMessage ?? t(SKILL_CATALOG_STATUS_LABELS[status]))
    : undefined,
)
const showRetryItem = computed(() => status === 'failed')
</script>

<template>
  <div
    data-testid="skills-submenu-list"
    class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-1"
  >
    <slot name="prepend" />
    <div v-if="showUserGroup" v-bind="userGroupAttrs">
      <MenuLabel v-if="showComfyGroup" :id="userSkillsLabelId">
        {{ t('agent.yourSkills') }}
      </MenuLabel>
      <MenuItem
        v-for="skill in skills"
        :key="skill.name"
        class="cursor-pointer"
        :aria-label="skill.name"
        :aria-description="skill.description"
        @select="emit('pick', skill)"
      >
        <i aria-hidden="true" class="icon-[lucide--book-open-text]" />
        <span class="flex max-w-64 min-w-0 flex-col">
          <span class="truncate">{{ skill.name }}</span>
          <span
            v-if="skill.description"
            class="truncate text-xs text-muted-foreground"
            >{{ skill.description }}</span
          >
        </span>
      </MenuItem>
      <div
        v-if="resolvedStatusMessage"
        role="status"
        class="px-2 py-1 text-xs text-muted-foreground"
      >
        {{ resolvedStatusMessage }}
      </div>
      <MenuItem
        v-if="showRetryItem"
        class="cursor-pointer"
        @select.prevent="emit('retry')"
      >
        <i aria-hidden="true" class="icon-[lucide--rotate-cw]" />
        <span>{{ t('g.retry') }}</span>
      </MenuItem>
    </div>
    <template v-if="showComfyGroup">
      <MenuSeparator v-if="showUserGroup" />
      <ComposerBuiltinSkillsGroup
        :skills="comfySkills"
        :status="comfyStatus"
        :status-message="comfyStatusMessage"
        @pick="emit('pick', $event)"
        @retry="emit('retryComfy')"
      />
    </template>
  </div>
  <div data-testid="skills-submenu-footer" class="shrink-0 px-1 pb-1">
    <MenuSeparator class="mt-0" />
    <MenuItem class="cursor-pointer" @select="emit('manage')">
      <i aria-hidden="true" class="icon-[lucide--settings-2]" />
      <span>{{ t('agent.manageSkills') }}</span>
    </MenuItem>
  </div>
</template>
