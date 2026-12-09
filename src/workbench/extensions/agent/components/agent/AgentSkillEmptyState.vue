<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'

const { createButtonId, canCreate } = defineProps<{
  createButtonId: string
  canCreate: boolean
}>()

const emit = defineEmits<{
  createWithAgent: []
}>()

const { t } = useI18n()
const builtinSkills = useBuiltinSkillsStore()
const builtinsSectionId = useId()
const expanded = ref(false)
const activeSkillName = ref<string | null>(null)

const availableBuiltins = computed(() =>
  builtinSkills.catalogConfirmed && !builtinSkills.loadFailed
    ? builtinSkills.visibleSkills
    : []
)

const activeSkill = computed(
  () =>
    availableBuiltins.value.find(
      (skill) => skill.name === activeSkillName.value
    ) ?? null
)

function toggleExpanded(): void {
  expanded.value = !expanded.value
  if (!expanded.value) activeSkillName.value = null
}

void builtinSkills.ensureSkills()

watch(
  () => availableBuiltins.value.length,
  (count) => {
    if (count === 0) {
      expanded.value = false
      activeSkillName.value = null
    }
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
        :aria-controls="builtinsSectionId"
        class="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-sm border-none bg-transparent px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        @click="toggleExpanded"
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
        {{ t('agent.builtinSkillsToggle') }}
      </button>

      <div
        v-if="expanded"
        :id="builtinsSectionId"
        class="mt-1 flex flex-col gap-1"
      >
        <i18n-t
          keypath="agent.builtinSkillsNote"
          tag="p"
          scope="global"
          class="m-0 px-2 py-1 text-xs leading-relaxed text-muted-foreground"
        >
          <template #command>
            <code class="font-mono text-foreground/80">/name</code>
          </template>
        </i18n-t>

        <div
          role="group"
          :aria-label="t('agent.builtinSkillsToggle')"
          class="flex flex-wrap gap-1.5 px-2 pt-0.5 pb-1"
        >
          <Button
            v-for="skill in availableBuiltins"
            :key="skill.name"
            type="button"
            variant="secondary"
            size="unset"
            :class="
              cn(
                'cursor-default rounded-md border border-solid border-transparent px-2 py-1 font-mono text-xs font-medium text-foreground/85 hover:border-border/50 hover:text-foreground',
                activeSkill?.name === skill.name &&
                  'border-border/50 bg-accent text-foreground'
              )
            "
            @mouseenter="activeSkillName = skill.name"
            @focus="activeSkillName = skill.name"
            @click="activeSkillName = skill.name"
          >
            {{ `/${skill.name}` }}
          </Button>
        </div>

        <div
          aria-live="polite"
          :title="activeSkill?.description || undefined"
          class="mx-2 min-h-13 rounded-lg bg-secondary/50 px-2.5 py-2 text-xs leading-normal text-muted-foreground"
        >
          <p v-if="activeSkill" class="m-0 line-clamp-2">
            <strong class="mr-1.5 font-mono font-semibold text-foreground">
              {{ `/${activeSkill.name}` }}
            </strong>
            <span>{{ activeSkill.description }}</span>
          </p>
          <p v-else class="m-0">
            {{ t('agent.builtinSkillsDetailPrompt') }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>
