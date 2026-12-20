<template>
  <div ref="root" class="flex flex-col gap-3">
    <div
      class="flex items-start gap-2"
      @keydown="onSearchKeydown"
      @focusout="highlightedId = undefined"
    >
      <SearchAutocomplete
        ref="search"
        v-model="query"
        class="min-w-0 flex-1"
        :anchor-class="
          cn(
            'h-auto min-h-10 flex-wrap gap-1',
            pendingMembers.length > 0 && 'pl-9',
          )
        "
        :input-class="
          cn('text-sm', pendingMembers.length > 0 && 'min-w-16 pl-0')
        "
        :active-descendant-id="highlightedId && chipDomId(highlightedId)"
        :active-descendant-owner-id="highlightedId && chipListId"
        size="lg"
        :placeholder="
          pendingMembers.length > 0
            ? ''
            : $t('projects.members.searchPlaceholder')
        "
        :accessible-label="$t('projects.members.searchLabel')"
        :clear-label="$t('projects.members.clearSearch')"
        :suggestions="disabled ? [] : matches"
        option-label="name"
        option-key="id"
        :selected-keys="pendingIds"
        open-on-focus
        :update-model-on-select="false"
        :disabled
        @update:selected-keys="setPending"
        @select="query = ''"
      >
        <template #leading>
          <span
            v-if="pendingMembers.length > 0"
            :id="chipListId"
            role="list"
            data-testid="project-member-chip-list"
            class="contents"
          >
            <Tag
              v-for="member in pendingMembers"
              :id="chipDomId(member.id)"
              :key="member.id"
              role="listitem"
              :aria-label="member.name"
              :data-pending-id="member.id"
              data-testid="project-member-chip"
              :label="member.name"
              :aria-current="member.id === highlightedId"
              :class="
                member.id === highlightedId &&
                'outline-1 outline-offset-1 outline-ring'
              "
              removable
              :remove-label="
                $t('projects.members.remove', { name: member.name })
              "
              :remove-tooltip="
                $t('projects.members.remove', { name: member.name })
              "
              @remove="removePending(member.id, $event)"
            />
          </span>
        </template>
        <template #suggestion="{ suggestion }">
          <MemberIdentity :name="suggestion.name" :email="suggestion.email" />
        </template>
      </SearchAutocomplete>
      <Button
        variant="secondary"
        size="lg"
        :disabled="disabled || pendingMembers.length === 0"
        @click="invitePending"
      >
        {{ $t('projects.members.invite') }}
      </Button>
    </div>
    <div role="status" aria-live="polite">
      <p
        v-if="query.trim() !== '' && matches.length === 0"
        class="m-0 text-sm text-muted-foreground"
      >
        {{ $t('projects.members.noMatches') }}
      </p>
    </div>

    <ul class="m-0 flex list-none flex-col gap-3 p-0">
      <li class="flex items-center gap-2">
        <MemberIdentity
          class="flex-1"
          :name="ownerName"
          :email="ownerEmail"
          you
        />
        <span class="text-sm text-muted-foreground">
          {{ $t('projects.members.owner') }}
        </span>
      </li>
      <li
        v-for="member in addedMembers"
        :key="member.id"
        :data-member-id="member.id"
        class="flex items-center gap-2"
      >
        <MemberIdentity
          class="flex-1"
          :name="member.name"
          :email="member.email"
        />
        <SingleSelect
          :model-value="member.role"
          :options="roleOptions"
          :accessible-label="
            $t('projects.members.roleFor', { name: member.name })
          "
          size="md"
          class="w-35 shrink-0"
          data-member-role
          :disabled
          @update:model-value="setRole(member.id, $event)"
        />
        <Button
          variant="textonly"
          size="icon"
          :disabled
          :tooltip="$t('projects.members.remove', { name: member.name })"
          :aria-label="$t('projects.members.remove', { name: member.name })"
          data-member-remove
          @click="remove(member.id, $event)"
        >
          <i class="icon-[lucide--x]" aria-hidden="true" />
        </Button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ProjectMemberInput } from '@comfyorg/ingest-types'
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import SearchAutocomplete from '@comfyorg/design-system/search-input/SearchAutocomplete'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'

import MemberIdentity from '@/platform/workspace/projects/MemberIdentity.vue'
import { chipKeyOutcome } from '@/platform/workspace/projects/chipKeyboard'
import {
  DEFAULT_PROJECT_ROLE,
  projectRoleOptions,
  toProjectRole,
} from '@/platform/workspace/projects/projectRoles'

const {
  candidates,
  ownerName,
  ownerEmail,
  disabled = false,
} = defineProps<{
  candidates: { id: string; name: string; email: string }[]
  ownerName: string
  ownerEmail: string
  disabled?: boolean
}>()

const members = defineModel<ProjectMemberInput[]>({ required: true })

const { t } = useI18n()

const query = ref('')
const search = useTemplateRef('search')
const root = useTemplateRef<HTMLElement>('root')
const pendingIds = ref<string[]>([])
const highlightedId = ref<string>()
const chipIdPrefix = useId()
const chipListId = `${chipIdPrefix}-chips`

function chipDomId(memberId: string) {
  return `${chipIdPrefix}-chip-${memberId}`
}

const roleOptions = computed(() =>
  projectRoleOptions.map(({ key, value }) => ({
    name: t(`projects.members.roles.${key}`),
    value,
  })),
)

const byId = computed(
  () => new Map(candidates.map((candidate) => [candidate.id, candidate])),
)

const addedMembers = computed(() =>
  members.value.flatMap(({ user_id, role }) => {
    const candidate = byId.value.get(user_id)
    return candidate ? [{ ...candidate, role }] : []
  }),
)

const pendingMembers = computed(() =>
  pendingIds.value.flatMap((id) => {
    const candidate = byId.value.get(id)
    return candidate ? [candidate] : []
  }),
)

const matches = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const taken = new Set(members.value.map((member) => member.user_id))
  return candidates.filter(
    ({ id, name, email }) =>
      !taken.has(id) &&
      (name.toLowerCase().includes(needle) ||
        email.toLowerCase().includes(needle)),
  )
})

function setPending(ids: string[] | undefined) {
  if (disabled) return
  pendingIds.value = ids ?? []
}

function isCaretAtStart(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement &&
    target.selectionStart === 0 &&
    target.selectionEnd === 0
  )
}

function onSearchKeydown(event: KeyboardEvent) {
  if (
    event.isComposing ||
    query.value !== '' ||
    !isCaretAtStart(event.target)
  ) {
    highlightedId.value = undefined
    return
  }
  const outcome = chipKeyOutcome(
    pendingIds.value,
    highlightedId.value,
    event.key,
  )
  highlightedId.value = outcome.highlighted
  if (outcome.kind === 'ignored') return
  event.preventDefault()
  const { removed } = outcome
  if (removed) setPending(pendingIds.value.filter((id) => id !== removed))
}

function focusPicker() {
  search.value?.focus({ keepClosed: true })
}

defineExpose({ focus: focusPicker })

function findInField(selector: string) {
  return root.value?.querySelector<HTMLElement>(selector) ?? null
}

function memberRowSelector(id: string) {
  return `[data-member-id="${CSS.escape(id)}"]`
}

function idAfter(ids: string[], id: string) {
  return ids[ids.indexOf(id) + 1]
}

function isKeyboardClick(event: Event) {
  return event instanceof MouseEvent && event.detail === 0
}

async function focusAfterRemoval(nextSelector: string | undefined) {
  await nextTick()
  const next = nextSelector ? findInField(nextSelector) : null
  if (next) next.focus()
  else focusPicker()
}

function removePending(id: string, event: Event) {
  if (disabled) return
  const nextId = idAfter(pendingIds.value, id)
  pendingIds.value = pendingIds.value.filter((pendingId) => pendingId !== id)
  if (isKeyboardClick(event)) {
    void focusAfterRemoval(
      nextId && `[data-pending-id="${CSS.escape(nextId)}"] button`,
    )
  }
}

async function revealInvited(id: string) {
  await nextTick()
  const row = findInField(memberRowSelector(id))
  row?.scrollIntoView({ block: 'nearest' })
  if (matches.value.length > 0) focusPicker()
  else row?.querySelector<HTMLElement>('[data-member-role]')?.focus()
}

function invitePending() {
  if (disabled || pendingMembers.value.length === 0) return
  const alreadyAdded = new Set(members.value.map((member) => member.user_id))
  const toAdd = pendingMembers.value
    .filter(({ id }) => !alreadyAdded.has(id))
    .map(({ id }) => ({ user_id: id, role: DEFAULT_PROJECT_ROLE }))
  if (toAdd.length > 0) {
    members.value = [...members.value, ...toAdd]
  }
  pendingIds.value = []
  query.value = ''
  const lastAdded = toAdd.at(-1)
  if (lastAdded) void revealInvited(lastAdded.user_id)
}

function setRole(id: string, value: string | number | undefined) {
  if (disabled) return
  members.value = members.value.map((member) =>
    member.user_id === id
      ? { ...member, role: toProjectRole(value) ?? member.role }
      : member,
  )
}

function remove(id: string, event: Event) {
  if (disabled) return
  const nextId = idAfter(
    addedMembers.value.map((member) => member.id),
    id,
  )
  members.value = members.value.filter((member) => member.user_id !== id)
  if (isKeyboardClick(event)) {
    void focusAfterRemoval(
      nextId && `${memberRowSelector(nextId)} [data-member-remove]`,
    )
  }
}
</script>
