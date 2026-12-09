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
const builtinsHeadingId = useId()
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

void builtinSkills.ensureSkills()

watch(
  () => availableBuiltins.value.length,
  (count) => {
    if (count === 0) activeSkillName.value = null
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

    <section
      v-if="availableBuiltins.length > 0"
      :aria-labelledby="builtinsHeadingId"
      class="mt-6 flex flex-col gap-1 border-t border-border/50 px-2 pt-3 pb-4"
    >
      <h3
        :id="builtinsHeadingId"
        class="m-0 px-2 py-1 text-xs font-medium text-muted-foreground"
      >
        {{ t('agent.builtinSkillsHeading') }}
      </h3>

      <i18n-t
        keypath="agent.builtinSkillsNote"
        tag="p"
        scope="global"
        class="m-0 px-2 pb-1 text-xs leading-relaxed text-muted-foreground"
      >
        <template #command>
          <code class="font-mono text-foreground/80">/name</code>
        </template>
      </i18n-t>

      <div
        role="group"
        :aria-labelledby="builtinsHeadingId"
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
        class="mx-2 min-h-10 rounded-lg bg-secondary/50 px-2.5 py-2 text-xs leading-normal text-muted-foreground"
      >
        <p v-if="activeSkill" class="m-0">
          <strong class="mr-1.5 font-mono font-semibold text-foreground">
            {{ `/${activeSkill.name}` }}
          </strong>
          <span>{{ activeSkill.description }}</span>
        </p>
        <p v-else class="m-0">
          {{ t('agent.builtinSkillsDetailPrompt') }}
        </p>
      </div>
    </section>
  </div>
</template>
