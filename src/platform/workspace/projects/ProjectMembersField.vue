<template>
  <div class="flex flex-col gap-3">
    <div class="relative flex items-center gap-2">
      <div
        class="flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-1 rounded-lg bg-secondary px-2 py-1 focus-within:ring-1 focus-within:ring-ring"
      >
        <span
          v-for="member in stagedMembers"
          :key="member.id"
          class="flex items-center gap-1 rounded-sm bg-muted px-2 py-0.5 text-xs"
        >
          {{ member.name }}
          <button
            type="button"
            class="flex cursor-pointer items-center border-none bg-transparent p-0 text-muted-foreground"
            :aria-label="
              $t('projects.members.removeStaged', { name: member.name })
            "
            @click="unstage(member.id)"
          >
            <i class="icon-[lucide--x] size-3" aria-hidden="true" />
          </button>
        </span>
        <input
          v-model="query"
          type="text"
          class="min-w-24 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          :placeholder="$t('projects.members.searchPlaceholder')"
          :aria-label="$t('projects.members.searchLabel')"
        />
        <SingleSelect
          v-if="stagedIds.length > 0"
          :model-value="inviteRole"
          :options="roleOptions"
          :accessible-label="$t('projects.members.inviteRole')"
          size="md"
          @update:model-value="inviteRole = toRole($event, inviteRole)"
        />
      </div>
      <Button
        variant="inverted"
        size="lg"
        :disabled="stagedIds.length === 0"
        @click="invite"
      >
        {{ $t('projects.members.invite') }}
      </Button>

      <ul
        v-if="query.trim() !== ''"
        class="absolute top-full right-0 left-0 z-10 m-0 mt-1 list-none rounded-lg border bg-background p-1"
      >
        <li
          v-if="matches.length === 0"
          class="px-3 py-2 text-sm text-muted-foreground"
        >
          {{ $t('projects.members.noMatches') }}
        </li>
        <li v-for="member in matches" :key="member.id">
          <Button
            variant="textonly"
            size="unset"
            class="w-full justify-start rounded-sm p-2"
            @click="stage(member.id)"
          >
            <MemberIdentity :name="member.name" :email="member.email" />
          </Button>
        </li>
      </ul>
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
          @update:model-value="setRole(member.id, $event)"
        />
        <Button
          variant="textonly"
          size="icon"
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
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'

import MemberIdentity from '@/platform/workspace/projects/MemberIdentity.vue'
import {
  DEFAULT_PROJECT_ROLE,
  projectRoleOptions,
  toProjectRole
} from '@/platform/workspace/projects/projectRoles'

const { candidates, ownerName, ownerEmail } = defineProps<{
  candidates: { id: string; name: string; email: string }[]
  ownerName: string
  ownerEmail: string
}>()

const members = defineModel<ProjectMemberInput[]>({ required: true })

const { t } = useI18n()

const query = ref('')
const stagedIds = ref<string[]>([])
const inviteRole = ref<ProjectRole>(DEFAULT_PROJECT_ROLE)

const roleOptions = computed(() =>
  projectRoleOptions.map(({ key, value }) => ({
    name: t(`projects.members.roles.${key}`),
    value
  }))
)

const byId = computed(
  () => new Map(candidates.map((candidate) => [candidate.id, candidate]))
)

const stagedMembers = computed(() =>
  stagedIds.value.flatMap((id) => byId.value.get(id) ?? [])
)

const addedMembers = computed(() =>
  members.value.flatMap(({ user_id, role }) => {
    const candidate = byId.value.get(user_id)
    return candidate ? [{ ...candidate, role }] : []
  })
)

const matches = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const taken = new Set([
    ...stagedIds.value,
    ...members.value.map((member) => member.user_id)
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

function stage(id: string) {
  stagedIds.value = [...stagedIds.value, id]
  query.value = ''
}

function unstage(id: string) {
  stagedIds.value = stagedIds.value.filter((staged) => staged !== id)
}

function invite() {
  members.value = [
    ...members.value,
    ...stagedIds.value.map((user_id) => ({ user_id, role: inviteRole.value }))
  ]
  stagedIds.value = []
  query.value = ''
}

function setRole(id: string, value: string | number | undefined) {
  members.value = members.value.map((member) =>
    member.user_id === id
      ? { ...member, role: toRole(value, member.role) }
      : member
  )
}

function remove(id: string) {
  members.value = members.value.filter((member) => member.user_id !== id)
}
</script>
