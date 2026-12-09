<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'

import SkillHoverPreview from './SkillHoverPreview.vue'

const { createButtonId, canCreate } = defineProps<{
  createButtonId: string
  canCreate: boolean
}>()

const emit = defineEmits<{
  createWithAgent: []
}>()

const { t } = useI18n()
const builtinSkills = useBuiltinSkillsStore()
const builtinsListId = useId()
const expanded = ref(false)

const availableBuiltins = computed(() =>
  builtinSkills.catalogConfirmed && !builtinSkills.loadFailed
    ? builtinSkills.visibleSkills
    : []
)

void builtinSkills.ensureSkills()

watch(
  () => availableBuiltins.value.length,
  (count) => {
    if (count === 0) expanded.value = false
  }
)
</script>

<template>
  <div class="flex flex-col">
    <div class="flex flex-col items-center px-5 pt-8 pb-2 text-center">
      <p class="m-0 text-[15px] font-medium text-foreground">
        {{ t('agent.skillsEmptyTitle') }}
      </p>
      <p class="m-0 mt-2 max-w-75 text-xs leading-normal text-muted-foreground">
        {{ t('agent.skillsEmptyBody') }}
      </p>
      <Button
        :id="createButtonId"
        type="button"
        variant="secondary"
        size="md"
        class="mt-4.5 px-3"
        :disabled="!canCreate"
        @click="emit('createWithAgent')"
      >
        <i aria-hidden="true" class="icon-[lucide--astroid] size-3" />
        {{ t('agent.createSkillWithAgent') }}
      </Button>
    </div>

    <div
      v-if="availableBuiltins.length > 0"
      class="mt-6 flex flex-col border-t border-border/50 px-2 pt-3"
    >
      <button
        type="button"
        :aria-expanded="expanded"
        :aria-controls="builtinsListId"
        class="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-sm border-none bg-transparent px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        @click="expanded = !expanded"
      >
        <i
          aria-hidden="true"
          :class="
            cn(
              'icon-[lucide--chevron-right] size-3 transition-transform',
              expanded && 'rotate-90'
            )
          "
        />
        {{
          t(
            'agent.comfySkillsAvailable',
            { count: availableBuiltins.length },
            availableBuiltins.length
          )
        }}
      </button>

      <div v-if="expanded" :id="builtinsListId" class="mt-1.5 flex flex-col">
        <i18n-t
          keypath="agent.comfySkillsNote"
          tag="p"
          scope="global"
          class="m-0 px-2 pb-1.5 text-xs leading-relaxed text-muted-foreground"
        >
          <template #command>
            <code class="font-mono text-foreground/80">/name</code>
          </template>
        </i18n-t>
        <ul
          :aria-label="t('agent.comfySkills')"
          class="m-0 flex list-none flex-col p-0"
        >
          <li
            v-for="skill in availableBuiltins"
            :key="skill.name"
            class="min-w-0"
          >
            <SkillHoverPreview :description="skill.description">
              <div
                tabindex="0"
                class="flex min-w-0 cursor-default flex-col gap-0.5 rounded-sm px-2 py-1.5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span class="truncate text-xs font-medium text-foreground">
                  {{ `/${skill.name}` }}
                </span>
                <span class="truncate text-xs text-muted-foreground">
                  {{ skill.description }}
                </span>
              </div>
            </SkillHoverPreview>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
