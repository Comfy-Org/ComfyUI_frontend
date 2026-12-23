<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import MenuContent from '@comfyorg/design-system/menu/MenuContent'
import { cn } from '@comfyorg/tailwind-utils'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { ref } from 'vue'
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
  focusPrompt: []
}>()
const { t } = useI18n()
const open = ref(false)
const skillPicked = ref(false)

function onOpenChange(next: boolean): void {
  open.value = next
  if (next) {
    skillPicked.value = false
    emit('opened')
  }
}

function pickSkill(skill: SkillReferenceMetadata): void {
  skillPicked.value = true
  emit('pick', skill)
}

function onCloseAutoFocus(event: Event): void {
  if (!skillPicked.value) return
  skillPicked.value = false
  event.preventDefault()
  emit('focusPrompt')
}
</script>

<template>
  <DropdownMenuRoot :open @update:open="onOpenChange">
    <DropdownMenuTrigger as-child>
      <Button
        :tooltip="t('agent.skills')"
        type="button"
        variant="muted-textonly"
        size="icon"
        :aria-label="t('agent.skills')"
        :class="cn(open && 'bg-accent')"
      >
        <i aria-hidden="true" class="icon-[lucide--book-open-text]" />
        <template #tooltip>
          <span class="inline-flex items-center gap-1.5">
            {{ t('agent.skills') }}
            <kbd
              class="inline-flex size-5 items-center justify-center rounded-sm bg-muted font-sans text-muted-foreground"
            >
              /
            </kbd>
          </span>
        </template>
      </Button>
    </DropdownMenuTrigger>
    <MenuContent
      side="top"
      align="start"
      :side-offset="4"
      width="compact"
      max-height="compact"
      class="agent-scope flex flex-col overflow-hidden p-0"
      @close-auto-focus="onCloseAutoFocus"
    >
      <ComposerSkillsMenuBody
        :skills
        :status
        :status-message
        :comfy-skills
        :comfy-status
        :comfy-status-message
        @pick="pickSkill"
        @retry="emit('retry')"
        @retry-comfy="emit('retryComfy')"
        @manage="emit('manage')"
      />
    </MenuContent>
  </DropdownMenuRoot>
</template>
