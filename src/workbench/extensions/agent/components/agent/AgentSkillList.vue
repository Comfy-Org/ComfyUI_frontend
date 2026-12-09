<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import {
  SKILL_CATALOG_STATUS_LABELS,
  useSkillCatalogStatus
} from '@/platform/skills/composables/useSkillCatalogStatus'
import { useSkillPacks } from '@/platform/skills/composables/useSkillPacks'
import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillDraftStore } from '@/platform/skills/stores/skillDraftStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillPack } from '@/platform/skills/types'
import { useDialogStore } from '@/stores/dialogStore'

import AgentSkillRow from './AgentSkillRow.vue'
import SkillHoverPreview from './SkillHoverPreview.vue'

const { initialFocus } = defineProps<{
  initialFocus?: { pack: string }
}>()

const emit = defineEmits<{
  back: []
  createWithAgent: []
  editWithAgent: [pack: SkillPack]
  edit: [pack: SkillPack]
}>()

const { t } = useI18n()
const skills = useSkillPacksStore()
const builtinSkills = useBuiltinSkillsStore()
const drafts = useSkillDraftStore()
const dialogStore = useDialogStore()
const { operatingPackName, deleteSkillPack } = useSkillPacks()
const status = useSkillCatalogStatus()
const backButtonId = useId()
const createButtonId = useId()
const yourSkillsHeadingId = useId()
const builtinsListId = useId()
const rowButtonIdPrefix = useId()
const builtinsExpanded = ref(false)

const canCreate = computed(() => skills.enabled && skills.catalogConfirmed)
const availableBuiltins = computed(() =>
  builtinSkills.catalogConfirmed && !builtinSkills.loadFailed
    ? builtinSkills.visibleSkills
    : []
)
const catalogStatusVisible = computed(
  () =>
    !skills.enabled ||
    status.value === 'unavailable' ||
    status.value === 'loading'
)
const catalogStatusRole = computed(() =>
  skills.enabled ? 'status' : undefined
)
const catalogStatusLabel = computed(() =>
  skills.enabled && status.value === 'loading'
    ? SKILL_CATALOG_STATUS_LABELS.loading
    : 'agent.skillsUnavailable'
)

function rowButtonId(name: string): string {
  return `${rowButtonIdPrefix}-${name}`
}

function initialFocusId(): string {
  if (initialFocus) return rowButtonId(initialFocus.pack)
  return backButtonId
}

async function removeSkill(pack: SkillPack, scope: string): Promise<void> {
  const deleted = await deleteSkillPack(pack)
  await nextTick()
  if (deleted) drafts.setDraft(scope, pack.name, null)
  const removed = !skills.packs.some((existing) => existing.name === pack.name)
  document
    .getElementById(removed ? createButtonId : rowButtonId(pack.name))
    ?.focus()
}

function confirmDelete(pack: SkillPack): void {
  const requestScope = skills.scope
  const dialog = showConfirmDialog({
    headerProps: { title: t('agent.deleteSkillTitle') },
    props: { promptText: t('agent.deleteSkillMessage', { name: pack.name }) },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('g.delete'),
      confirmVariant: 'destructive',
      onCancel: () => dialogStore.closeDialog(dialog),
      onConfirm: async () => {
        dialogStore.closeDialog(dialog)
        if (!skills.isCurrentScope(requestScope)) return
        await removeSkill(pack, requestScope)
      }
    }
  })
}

function confirmDiscardDraft(name: string): void {
  const scope = skills.scope
  const dialog = showConfirmDialog({
    headerProps: { title: t('agent.discardDraftTitle') },
    props: { promptText: t('agent.discardDraftMessage') },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('agent.discardDraft'),
      confirmVariant: 'destructive',
      onCancel: () => dialogStore.closeDialog(dialog),
      onConfirm: async () => {
        dialogStore.closeDialog(dialog)
        drafts.setDraft(scope, name, null)
        await nextTick()
        document.getElementById(rowButtonId(name))?.focus()
      }
    }
  })
}

void skills.refreshPacks()
void builtinSkills.ensureSkills()

watch(
  () => availableBuiltins.value.length,
  (count) => {
    if (count === 0) builtinsExpanded.value = false
  }
)

onMounted(async () => {
  await nextTick()
  document.getElementById(initialFocusId())?.focus()
})
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div class="flex h-10 shrink-0 items-center gap-1 px-2">
      <Button
        :id="backButtonId"
        :tooltip="t('agent.backToChat')"
        tooltip-side="bottom"
        type="button"
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="t('agent.backToChat')"
        class="size-6 shrink-0"
        @click="emit('back')"
      >
        <i aria-hidden="true" class="icon-[lucide--chevron-left]" />
      </Button>
      <h2 class="m-0 flex-1 text-xs font-normal text-muted-foreground">
        {{ t('agent.skills') }}
      </h2>
      <Button
        v-if="skills.enabled && status !== 'unavailable' && status !== 'empty'"
        :id="createButtonId"
        type="button"
        variant="secondary"
        size="sm"
        :disabled="!canCreate"
        @click="emit('createWithAgent')"
      >
        <i aria-hidden="true" class="icon-[lucide--astroid] size-3" />
        {{ t('agent.createWithAgent') }}
      </Button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <p
        v-if="catalogStatusVisible"
        :role="catalogStatusRole"
        class="m-0 px-2 py-8 text-center text-sm text-muted-foreground"
      >
        {{ t(catalogStatusLabel) }}
      </p>
      <div
        v-else-if="status === 'failed'"
        class="flex flex-col items-center gap-3 px-2 py-8"
      >
        <p role="alert" class="m-0 text-center text-sm text-muted-foreground">
          {{
            skills.loadFailureReason ?? t(SKILL_CATALOG_STATUS_LABELS.failed)
          }}
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          @click="skills.ensurePacks()"
        >
          {{ t('g.retry') }}
        </Button>
      </div>
      <div v-else-if="status === 'empty'" class="flex flex-col">
        <div class="flex flex-col items-center px-5 pt-8 pb-2 text-center">
          <p class="m-0 text-[15px] font-medium text-foreground">
            {{ t('agent.skillsEmptyTitle') }}
          </p>
          <p
            class="m-0 mt-2 max-w-[300px] text-xs leading-normal text-muted-foreground"
          >
            {{ t('agent.skillsEmptyBody') }}
          </p>
          <Button
            :id="createButtonId"
            type="button"
            variant="secondary"
            size="md"
            class="mt-[18px] px-3"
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
            :aria-expanded="builtinsExpanded"
            :aria-controls="builtinsListId"
            class="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-sm border-none bg-transparent px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            @click="builtinsExpanded = !builtinsExpanded"
          >
            <i
              aria-hidden="true"
              :class="
                cn(
                  'icon-[lucide--chevron-right] size-3 transition-transform',
                  builtinsExpanded && 'rotate-90'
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

          <div
            v-if="builtinsExpanded"
            :id="builtinsListId"
            class="mt-1.5 flex flex-col"
          >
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
      <template v-else>
        <h3
          :id="yourSkillsHeadingId"
          class="m-0 px-2 pt-1 pb-1.5 text-[11px] font-normal tracking-wider text-muted-foreground uppercase"
        >
          {{ t('agent.yourSkills') }}
        </h3>
        <ul
          :aria-labelledby="yourSkillsHeadingId"
          class="m-0 flex list-none flex-col p-0"
        >
          <AgentSkillRow
            v-for="pack in skills.packs"
            :key="pack.name"
            :pack
            :button-id="rowButtonId(pack.name)"
            :busy="operatingPackName === pack.name"
            :disabled="operatingPackName !== null"
            :has-draft="drafts.editDraftFor(pack.name) !== undefined"
            @edit-with-agent="emit('editWithAgent', pack)"
            @edit="emit('edit', pack)"
            @delete="confirmDelete(pack)"
            @discard-draft="confirmDiscardDraft(pack.name)"
          />
        </ul>
      </template>
    </div>
  </div>
</template>
