<template>
  <AppDialogPanel
    class="max-w-125"
    body-class="flex flex-col gap-4 text-sm"
    @close="close"
  >
    <template #title>
      {{ project ? $t('projects.edit.title') : $t('projects.create.title') }}
    </template>

    <ProjectFrozenNotice v-if="isFrozen" />
    <ProjectLimitNotice
      v-else-if="failure?.kind === 'limit_reached'"
      :max-active="maxActive"
    />
    <ProjectFrozenNotice
      v-else-if="failure?.kind === 'not_available'"
      scope="workspace"
    />
    <Message v-else-if="failureMessage" severity="error">
      {{ failureMessage }}
    </Message>

    <div v-if="!project" class="flex flex-col gap-1">
      <span class="font-semibold">{{ $t('projects.form.workspace') }}</span>
      <span class="text-muted-foreground">{{ workspaceName }}</span>
    </div>

    <div class="flex flex-col gap-2">
      <label for="project-name" class="font-semibold">
        {{ $t('projects.form.name') }}
      </label>
      <Input
        id="project-name"
        ref="nameInput"
        v-model="name"
        :placeholder="$t('projects.form.namePlaceholder')"
        :maxlength="NAME_MAX_LENGTH"
        :disabled="!canEdit"
        :aria-invalid="failure?.kind === 'name_taken' || undefined"
        @keydown.enter="submit"
      />
    </div>

    <div class="flex flex-col gap-2">
      <label for="project-description" class="font-semibold">
        {{ $t('projects.form.description') }}
      </label>
      <Textarea
        id="project-description"
        v-model="description"
        :placeholder="$t('projects.form.descriptionPlaceholder')"
        :maxlength="DESCRIPTION_MAX_LENGTH"
        :disabled="!canEdit"
      />
    </div>

    <div v-if="!project" class="flex flex-col gap-2">
      <span class="font-semibold">{{ $t('projects.form.members') }}</span>
      <ProjectMembersField
        v-model="members"
        :candidates
        :owner-name
        :owner-email
      />
    </div>

    <div class="flex flex-col gap-2">
      <span class="font-semibold">{{ $t('projects.form.runOn') }}</span>
      <SingleSelect
        :model-value="runOn"
        :options="runOnOptions"
        :accessible-label="$t('projects.form.runOn')"
        :disabled="!canEdit"
        @update:model-value="runOn = $event === OWN ? OWN : SHARED"
      >
        <template #icon>
          <i class="icon-[lucide--cloud]" aria-hidden="true" />
        </template>
      </SingleSelect>
    </div>

    <template #footer>
      <Button variant="muted-textonly" @click="close">
        {{ $t('g.cancel') }}
      </Button>
      <Button
        variant="inverted"
        size="lg"
        :loading="saving"
        :disabled="!canSubmit"
        @click="submit"
      >
        {{
          project ? $t('projects.edit.submit') : $t('projects.create.submit')
        }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import type { Project, ProjectMemberInput } from '@comfyorg/ingest-types'
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Message from '@comfyorg/design-system/message/Message'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/composables/auth/useCurrentUser'
import ProjectFrozenNotice from '@/platform/workspace/projects/ProjectFrozenNotice.vue'
import ProjectLimitNotice from '@/platform/workspace/projects/ProjectLimitNotice.vue'
import ProjectMembersField from '@/platform/workspace/projects/ProjectMembersField.vue'
import { PROJECT_FORM_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import type { ProjectFailure } from '@/platform/workspace/projects/projectFailure'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

const NAME_MAX_LENGTH = 80
const DESCRIPTION_MAX_LENGTH = 500
const UNTITLED = 'Untitled'
const SHARED = 'shared'
const OWN = 'own'

const { project, onSaved } = defineProps<{
  project?: Project
  onSaved?: (project: Project) => void
}>()

const { t } = useI18n()
const toast = useToast()
const dialogStore = useDialogStore()
const projectsStore = useProjectsStore()
const workspaceStore = useTeamWorkspaceStore()
const { userDisplayName, userEmail } = useCurrentUser()

const nameInput = useTemplateRef<InstanceType<typeof Input>>('nameInput')

const name = ref(project?.name ?? '')
const description = ref(project?.description ?? '')
const runOn = ref<typeof SHARED | typeof OWN>(
  project?.shared_cloud_allowed === false ? OWN : SHARED
)
const members = ref<ProjectMemberInput[]>([])
const saving = ref(false)
const failure = ref<ProjectFailure | null>(null)

const workspaceName = computed(() => workspaceStore.workspaceName)
const ownerName = computed(() => userDisplayName.value ?? userEmail.value ?? '')
const ownerEmail = computed(() => userEmail.value ?? '')
const maxActive = computed(() => projectsStore.quota?.max_active ?? 0)

const candidates = computed(() =>
  workspaceStore.members.filter(
    ({ email }) => email.toLowerCase() !== userEmail.value?.toLowerCase()
  )
)

const isFrozen = computed(() => project !== undefined && !project.writable)
const canEdit = computed(
  () =>
    project === undefined ||
    (project.writable &&
      !project.is_default &&
      project.permissions.project === 'write')
)
const canSubmit = computed(
  () =>
    canEdit.value &&
    !saving.value &&
    (project === undefined || name.value.trim() !== '')
)

const runOnOptions = computed(() => [
  { name: t('projects.form.runOnShared'), value: SHARED },
  { name: t('projects.form.runOnOwn'), value: OWN }
])

const failureMessage = computed(() => {
  const current = failure.value
  switch (current?.kind) {
    case 'permission_denied':
      return t('projects.errors.permissionDenied')
    case 'name_taken':
      return t('projects.errors.nameTaken')
    case 'invalid_request':
      return t('projects.errors.invalidRequest')
    case 'not_workspace_member':
      return namesOf(current.userIds)
    case 'project_frozen':
      return t('projects.frozen.message')
    case 'not_found':
      return t('projects.errors.notFound')
    case 'unknown':
      return t('projects.errors.unknown')
    default:
      return undefined
  }
})

function namesOf(userIds: string[]): string {
  const names = userIds.flatMap(
    (id) =>
      workspaceStore.members.find((member) => member.id === id)?.name ?? []
  )
  return names.length > 0
    ? t('projects.errors.notWorkspaceMember', { names: names.join(', ') })
    : t('projects.errors.notWorkspaceMemberUnknown')
}

function close() {
  dialogStore.closeDialog({ key: PROJECT_FORM_DIALOG_KEY })
}

async function submit() {
  if (!canSubmit.value) return
  saving.value = true
  failure.value = null
  const fields = {
    description: description.value.trim(),
    shared_cloud_allowed: runOn.value === SHARED
  }
  const outcome = project
    ? await projectsStore.update(project.id, {
        ...fields,
        name: name.value.trim()
      })
    : await projectsStore.create({
        ...fields,
        name: name.value.trim() || UNTITLED,
        members: members.value
      })
  saving.value = false
  if (!outcome.ok) {
    failure.value = outcome.failure
    return
  }
  onSaved?.(outcome.project)
  toast.success(
    project ? t('projects.edit.saved') : t('projects.create.created')
  )
  close()
}

onMounted(() => {
  nameInput.value?.focus()
  if (!project) void workspaceStore.ensureMembersLoaded()
})
</script>
