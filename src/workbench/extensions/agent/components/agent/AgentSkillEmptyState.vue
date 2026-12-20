<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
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
const idPrefix = useId()
const builtinsHeadingId = `${idPrefix}-heading`
const tabpanelId = `${idPrefix}-detail`
const tablistRef = useTemplateRef<HTMLDivElement>('tablist')
const selectedSkillName = ref<string | null>(null)
const hoveredSkillName = ref<string | null>(null)

const availableBuiltins = computed(() =>
  builtinSkills.catalogConfirmed && !builtinSkills.loadFailed
    ? builtinSkills.visibleSkills
    : [],
)

const selectedIndex = computed(() =>
  selectedSkillName.value === null
    ? -1
    : availableBuiltins.value.findIndex(
        (skill) => skill.name === selectedSkillName.value,
      ),
)

const selectedSkill = computed(() =>
  selectedIndex.value >= 0
    ? availableBuiltins.value[selectedIndex.value]
    : null,
)

const hoveredSkill = computed(() =>
  hoveredSkillName.value === null
    ? null
    : (availableBuiltins.value.find(
        (skill) => skill.name === hoveredSkillName.value,
      ) ?? null),
)

const displayedSkill = computed(() => hoveredSkill.value ?? selectedSkill.value)

const tabbableIndex = computed(() =>
  selectedIndex.value >= 0 ? selectedIndex.value : 0,
)

function tabId(index: number): string {
  return `${idPrefix}-tab-${index}`
}

function selectSkill(name: string): void {
  hoveredSkillName.value = null
  selectedSkillName.value = name
}

function resolveNextTabIndex(
  key: string,
  currentIndex: number,
  count: number,
): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (currentIndex + 1) % count
    case 'ArrowLeft':
    case 'ArrowUp':
      return (currentIndex - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

function onTabKeydown(event: KeyboardEvent, index: number): void {
  const count = availableBuiltins.value.length
  if (count === 0) return

  const nextIndex = resolveNextTabIndex(event.key, index, count)
  if (nextIndex === null) return

  event.preventDefault()
  selectSkill(availableBuiltins.value[nextIndex].name)
  const tabs = tablistRef.value?.querySelectorAll<HTMLElement>('[role="tab"]')
  tabs?.[nextIndex]?.focus()
}

void builtinSkills.ensureSkills()

watch(
  () => availableBuiltins.value.length,
  (count) => {
    if (count === 0) {
      selectedSkillName.value = null
      hoveredSkillName.value = null
    }
  },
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
      @mouseleave="hoveredSkillName = null"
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
        ref="tablist"
        role="tablist"
        :aria-labelledby="builtinsHeadingId"
        class="flex flex-wrap gap-1.5 px-2 pt-0.5 pb-1"
      >
        <Button
          v-for="(skill, index) in availableBuiltins"
          :id="tabId(index)"
          :key="skill.name"
          type="button"
          role="tab"
          variant="secondary"
          size="unset"
          :aria-selected="selectedIndex === index"
          :aria-controls="tabpanelId"
          :tabindex="tabbableIndex === index ? 0 : -1"
          :class="
            cn(
              'cursor-default rounded-md border border-solid border-transparent px-2 py-1 font-mono text-xs font-medium text-foreground/85 hover:border-border/50 hover:text-foreground',
              displayedSkill?.name === skill.name &&
                'border-border/50 bg-accent text-foreground',
            )
          "
          @mouseenter="hoveredSkillName = skill.name"
          @focus="selectSkill(skill.name)"
          @click="selectSkill(skill.name)"
          @keydown="onTabKeydown($event, index)"
        >
          {{ `/${skill.name}` }}
        </Button>
      </div>

      <div
        :id="tabpanelId"
        role="tabpanel"
        :aria-labelledby="
          selectedIndex >= 0 ? tabId(selectedIndex) : builtinsHeadingId
        "
        aria-live="polite"
        class="mx-2 min-h-10 rounded-lg bg-secondary/50 px-2.5 py-2 text-xs leading-normal text-muted-foreground"
      >
        <p v-if="displayedSkill" class="m-0">
          <strong class="mr-1.5 font-mono font-semibold text-foreground">
            {{ `/${displayedSkill.name}` }}
          </strong>
          <span>{{ displayedSkill.description }}</span>
        </p>
        <p v-else class="m-0">
          {{ t('agent.builtinSkillsDetailPrompt') }}
        </p>
      </div>
    </section>
  </div>
</template>
