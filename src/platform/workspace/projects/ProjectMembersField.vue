<template>
  <div class="flex flex-col gap-3">
    <div class="flex items-start gap-2">
      <SearchAutocomplete
        ref="search"
        v-model="query"
        class="min-w-0 flex-1"
        anchor-class="h-auto min-h-10 flex-wrap gap-1"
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
        :update-model-on-select="false"
        :disabled
        @select="pick"
      >
        <template #leading>
          <div
            v-if="pendingMembers.length > 0"
            class="ml-7 flex flex-wrap items-center gap-1"
          >
            <Tag
              v-for="member in pendingMembers"
              :key="member.id"
              :label="member.name"
              removable
              :remove-label="
                $t('projects.members.remove', { name: member.name })
              "
              @remove="removePending(member.id)"
            />
          </div>
        </template>
        <template #suggestion="{ suggestion }">
          <MemberIdentity :name="suggestion.name" :email="suggestion.email" />
        </template>
      </SearchAutocomplete>
      <SingleSelect
        :model-value="inviteRole"
        :options="roleOptions"
        :accessible-label="$t('projects.members.inviteRole')"
        :disabled
        @update:model-value="inviteRole = toRole($event, inviteRole)"
      />
      <Button
        variant="inverted"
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

    <ul class="m-0 flex list-none flex-col gap-2 p-0">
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
          :disabled
          @update:model-value="setRole(member.id, $event)"
        />
        <Button
          variant="textonly"
          size="icon"
          :disabled
          :aria-label="$t('projects.members.remove', { name: member.name })"
          @click="remove(member.id)"
        >
          <i class="icon-[lucide--x]" aria-hidden="true" />
        </Button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import type { ProjectMemberInput, ProjectRole } from '@comfyorg/ingest-types'
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import SearchAutocomplete from '@comfyorg/design-system/search-input/SearchAutocomplete'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'

import MemberIdentity from '@/platform/workspace/projects/MemberIdentity.vue'
import {
  DEFAULT_PROJECT_ROLE,
  projectRoleOptions,
  toProjectRole
} from '@/platform/workspace/projects/projectRoles'

const {
  candidates,
  ownerName,
  ownerEmail,
  disabled = false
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
const inviteRole = ref<ProjectRole>(DEFAULT_PROJECT_ROLE)
const pendingIds = ref<string[]>([])

const roleOptions = computed(() =>
  projectRoleOptions.map(({ key, value }) => ({
    name: t(`projects.members.roles.${key}`),
    value
  }))
)

const byId = computed(
  () => new Map(candidates.map((candidate) => [candidate.id, candidate]))
)

const addedMembers = computed(() =>
  members.value.flatMap(({ user_id, role }) => {
    const candidate = byId.value.get(user_id)
    return candidate ? [{ ...candidate, role }] : []
  })
)

const pendingMembers = computed(() =>
  pendingIds.value.flatMap((id) => {
    const candidate = byId.value.get(id)
    return candidate ? [candidate] : []
  })
)

const matches = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const taken = new Set([
    ...members.value.map((member) => member.user_id),
    ...pendingIds.value
  ])
  return candidates.filter(
    ({ id, name, email }) =>
      !taken.has(id) &&
      (name.toLowerCase().includes(needle) ||
        email.toLowerCase().includes(needle))
  )
})

function toRole(
  value: string | number | undefined,
  fallback: ProjectRole
): ProjectRole {
  return toProjectRole(value) ?? fallback
}

function pick(candidate: { id: string }) {
  if (disabled) return
  if (!pendingIds.value.includes(candidate.id)) {
    pendingIds.value = [...pendingIds.value, candidate.id]
  }
  query.value = ''
  search.value?.focus()
}

function removePending(id: string) {
  if (disabled) return
  pendingIds.value = pendingIds.value.filter((pendingId) => pendingId !== id)
}

function invitePending() {
  if (disabled || pendingMembers.value.length === 0) return
  const alreadyAdded = new Set(members.value.map((member) => member.user_id))
  const toAdd = pendingMembers.value
    .filter(({ id }) => !alreadyAdded.has(id))
    .map(({ id }) => ({ user_id: id, role: inviteRole.value }))
  if (toAdd.length > 0) {
    members.value = [...members.value, ...toAdd]
  }
  pendingIds.value = []
  query.value = ''
}

function setRole(id: string, value: string | number | undefined) {
  if (disabled) return
  members.value = members.value.map((member) =>
    member.user_id === id
      ? { ...member, role: toRole(value, member.role) }
      : member
  )
}

function remove(id: string) {
  if (disabled) return
  members.value = members.value.filter((member) => member.user_id !== id)
}
</script>
