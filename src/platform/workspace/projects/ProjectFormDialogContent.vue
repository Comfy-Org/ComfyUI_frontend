<template>
  <AppDialogPanel
    class="w-150 max-w-[92vw]"
    body-class="flex min-h-0 flex-col gap-5 overflow-y-auto text-sm"
    @close="close"
  >
    <template #title>
      <span class="font-semibold">
        {{ project ? $t('projects.edit.title') : $t('projects.create.title') }}
      </span>
    </template>

    <ProjectFrozenNotice v-if="isFrozen" />
    <ProjectLimitNotice
      v-else-if="failure?.kind === 'limit_reached'"
      :max-active="limitMaxActive"
    />
    <ProjectFrozenNotice
      v-else-if="failure?.kind === 'not_available'"
      scope="workspace"
    />
    <Message v-else-if="failureMessage" :id="ERROR_ID" severity="error">
      <template #icon>
        <i class="icon-[lucide--circle-alert]" />
      </template>
      {{ failureMessage }}
    </Message>

    <fieldset
      :disabled="saving"
      class="m-0 flex min-w-0 flex-col gap-5 border-0 p-0"
    >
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
          :disabled="!capabilities.can_edit"
          :aria-invalid="failure?.kind === 'name_taken' || undefined"
          :aria-describedby="nameErrorShown ? ERROR_ID : undefined"
          @keydown.enter="onNameEnter"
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
          :disabled="!capabilities.can_edit"
        />
      </div>

      <div v-if="!project" class="flex flex-col gap-2">
        <span class="font-semibold">{{ $t('projects.form.members') }}</span>
        <div
          v-if="ownersNoteShown"
          role="note"
          class="flex items-center gap-2 rounded-lg border border-border/50 bg-secondary p-3"
        >
          <i
            class="icon-[lucide--info] text-muted-foreground"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1">
            {{ $t('projects.members.ownersSeeOutputs') }}
          </span>
          <Button
            variant="textonly"
            size="icon"
            :tooltip="$t('g.close')"
            :aria-label="$t('g.close')"
            @click="dismissOwnersNote"
          >
            <i class="icon-[lucide--x]" aria-hidden="true" />
          </Button>
        </div>
        <ProjectMembersField
          ref="membersField"
          v-model="members"
          :disabled="saving"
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
          :disabled="saving || !capabilities.can_change_run_on"
          @update:model-value="runOn = $event === OWN ? OWN : SHARED"
        >
          <template #icon>
            <i class="icon-[lucide--cloud]" aria-hidden="true" />
          </template>
        </SingleSelect>
      </div>

      <div
        v-if="!project && frames.isAvailable()"
        class="flex flex-col gap-2"
        data-testid="project-build-field"
      >
        <span class="font-semibold">{{ $t('projects.form.customBuild') }}</span>
        <p class="m-0 text-muted-foreground">
          {{
            runOn === OWN
              ? $t('projects.form.customBuildOwnHint')
              : $t('projects.form.customBuildCloudHint')
          }}
        </p>
        <div v-if="addBuild" class="flex items-center gap-2">
          <span class="min-w-0 flex-1">{{
            $t('projects.form.customBuildPending')
          }}</span>
          <Button
            variant="muted-textonly"
            size="sm"
            :disabled="saving"
            @click="addBuild = false"
          >
            {{ $t('projects.form.customBuildRemove') }}
          </Button>
        </div>
        <Button
          v-else
          class="self-start"
          variant="secondary"
          size="sm"
          :disabled="saving"
          @click="addBuild = true"
        >
          <i class="icon-[lucide--plus]" aria-hidden="true" />
          {{ $t('projects.form.customBuildAdd') }}
        </Button>
      </div>
    </fieldset>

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
import { reportError } from '@comfyorg/telemetry/reportError'
import type { ProjectSwitchOutcome } from '@comfyorg/telemetry/types'
import type {
  Project,
  ProjectCapabilities,
  ProjectMemberInput,
  UpdateProjectRequest
} from '@comfyorg/ingest-types'
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Message from '@comfyorg/design-system/message/Message'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import ProjectFrozenNotice from '@/platform/workspace/projects/ProjectFrozenNotice.vue'
import ProjectLimitNotice from '@/platform/workspace/projects/ProjectLimitNotice.vue'
import ProjectMembersField from '@/platform/workspace/projects/ProjectMembersField.vue'
import { PROJECT_FORM_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import type { ProjectFailure } from '@/platform/workspace/projects/projectFailure'
import type { ProjectOutcome } from '@/platform/workspace/projects/projectsStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  trackProjectActionRefused,
  trackProjectCreated
} from '@/platform/workspace/projects/projectsTelemetry'
import {
  MAX_UNTITLED_ATTEMPTS,
  nextUntitledNumber
} from '@/platform/workspace/projects/untitledProjectName'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'
import { isAbortError } from '@/utils/typeGuardUtil'

const NAME_MAX_LENGTH = 80
const DESCRIPTION_MAX_LENGTH = 500
const IME_KEY_CODE = 229
const ERROR_ID = 'project-form-error'
const CREATOR_CAPABILITIES: ProjectCapabilities = {
  can_edit: true,
  can_change_run_on: true
}
const FROZEN_CAPABILITIES: ProjectCapabilities = {
  can_edit: false,
  can_change_run_on: false
}
const BLOCKING_FAILURES: ProjectFailure['kind'][] = [
  'project_frozen',
  'limit_reached',
  'not_available',
  'permission_denied'
]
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
const frames = usePlatformFrameStore()
const { userDisplayName, userEmail, resolvedUserInfo } = useCurrentUser()

const nameInput = useTemplateRef<InstanceType<typeof Input>>('nameInput')
const membersField = useTemplateRef('membersField')

const name = ref(project?.name ?? '')
const description = ref(project?.description ?? '')
const runOn = ref<typeof SHARED | typeof OWN>(
  project?.shared_cloud_allowed === false ? OWN : SHARED
)
const members = ref<ProjectMemberInput[]>([])
const addBuild = ref(false)
const saving = ref(false)
const ownersNoteShown = ref(true)
const failure = ref<ProjectFailure | null>(null)
const departedNames = ref<string[]>([])
let disposed = false

const workspaceName = computed(() => workspaceStore.workspaceName)
const ownerName = computed(() => userDisplayName.value ?? userEmail.value ?? '')
const ownerEmail = computed(() => userEmail.value ?? '')
const currentUserId = computed(() => resolvedUserInfo.value?.id)
const limitMaxActive = computed(() =>
  failure.value?.kind === 'limit_reached' && failure.value.maxActive
    ? failure.value.maxActive
    : projectsStore.quota?.max_active
)
const nameErrorShown = computed(
  () =>
    failure.value?.kind === 'name_taken' ||
    failure.value?.kind === 'invalid_request'
)

const candidates = computed(() =>
  workspaceStore.members.filter(({ id }) => id !== currentUserId.value)
)

watch(
  () => [workspaceStore.membersLoaded, candidates.value] as const,
  ([loaded]) => {
    if (loaded) dropMembers((id) => !candidateIds.value.has(id))
  }
)

const candidateIds = computed(
  () => new Set(candidates.value.map(({ id }) => id))
)

const isFrozen = computed(
  () =>
    project !== undefined &&
    (!project.writable || failure.value?.kind === 'project_frozen')
)
const isBlocked = computed(
  () => failure.value !== null && BLOCKING_FAILURES.includes(failure.value.kind)
)
const capabilities = ref(project?.capabilities ?? CREATOR_CAPABILITIES)
const changes = computed<UpdateProjectRequest>(() => ({
  ...(name.value.trim() !== project?.name.trim() && {
    name: name.value.trim()
  }),
  ...(description.value.trim() !== (project?.description ?? '').trim() && {
    description: description.value.trim()
  }),
  ...((runOn.value === SHARED) !==
    (project?.shared_cloud_allowed !== false) && {
    shared_cloud_allowed: runOn.value === SHARED
  })
}))
const canSubmit = computed(
  () =>
    !isBlocked.value &&
    !saving.value &&
    (project === undefined ||
      (name.value.trim() !== '' && Object.keys(changes.value).length > 0))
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
      return notWorkspaceMemberMessage()
    case 'not_found':
      return t('projects.errors.notFound')
    case 'unknown':
      return t('projects.errors.unknown')
    default:
      return undefined
  }
})

function dropMembers(shouldDrop: (userId: string) => boolean) {
  const kept = members.value.filter(({ user_id }) => !shouldDrop(user_id))
  if (kept.length !== members.value.length) members.value = kept
}

function notWorkspaceMemberMessage(): string {
  return departedNames.value.length > 0
    ? t('projects.errors.notWorkspaceMember', {
        names: departedNames.value.join(', ')
      })
    : t('projects.errors.notWorkspaceMemberUnknown')
}

function dropDepartedMembers(userIds: string[]) {
  const gone = new Set(userIds)
  departedNames.value = workspaceStore.members.flatMap((member) =>
    gone.has(member.id) ? member.name : []
  )
  dropMembers((id) => gone.has(id))
  void workspaceStore.fetchMembers().catch(() => [])
}

function dismissOwnersNote() {
  ownersNoteShown.value = false
  membersField.value?.focus()
}

function close() {
  dialogStore.closeDialog({ key: PROJECT_FORM_DIALOG_KEY })
}

function onNameEnter(event: KeyboardEvent) {
  if (!event.isComposing && event.keyCode !== IME_KEY_CODE) void submit()
}

function createPayload(projectName: string) {
  return {
    name: projectName,
    description: description.value.trim(),
    shared_cloud_allowed: runOn.value === SHARED,
    members: members.value.filter(
      ({ user_id }) => user_id !== currentUserId.value
    )
  }
}

async function createWithUntitledFallback(): Promise<ProjectOutcome> {
  const formatUntitled = (number: number) =>
    t('projects.form.untitledDefault', { number })
  const taken = new Set(projectsStore.projects.map(({ name: title }) => title))
  let nextNumber = 1
  let outcome: ProjectOutcome = { ok: false, failure: { kind: 'name_taken' } }
  for (let attempt = 0; attempt < MAX_UNTITLED_ATTEMPTS; attempt++) {
    nextNumber = nextUntitledNumber(taken, formatUntitled, nextNumber)
    const candidateName = formatUntitled(nextNumber)
    outcome = await projectsStore.create(createPayload(candidateName))
    if (outcome.ok || outcome.failure.kind !== 'name_taken' || disposed) {
      return outcome
    }
    taken.add(candidateName)
    nextNumber++
  }
  return outcome
}

function saveProject(): Promise<ProjectOutcome> {
  if (project) return projectsStore.update(project.id, changes.value)
  const trimmedName = name.value.trim()
  return trimmedName === ''
    ? createWithUntitledFallback()
    : projectsStore.create(createPayload(trimmedName))
}

function applyFailure(outcomeFailure: ProjectFailure) {
  failure.value = outcomeFailure
  if (outcomeFailure.kind === 'project_frozen') {
    capabilities.value = FROZEN_CAPABILITIES
  } else if (outcomeFailure.kind === 'not_workspace_member') {
    dropDepartedMembers(outcomeFailure.userIds)
  }
}

async function submit() {
  if (!canSubmit.value) return
  saving.value = true
  failure.value = null
  const nameLeftDefault = name.value.trim() === ''
  const memberCount = members.value.filter(
    ({ user_id }) => user_id !== currentUserId.value
  ).length
  const outcome = await saveProject()
  saving.value = false
  if (!project) {
    trackProjectCreated({
      outcome: outcome.ok ? 'succeeded' : 'failed',
      nameLeftDefault,
      memberCount
    })
  }
  if (!outcome.ok) {
    if (
      outcome.failure.kind === 'permission_denied' ||
      outcome.failure.kind === 'project_frozen'
    ) {
      trackProjectActionRefused(outcome.failure.kind, 'project_form')
    }
    if (!disposed) applyFailure(outcome.failure)
    return
  }
  onSaved?.(outcome.project)
  toast.success(
    project ? t('projects.edit.saved') : t('projects.create.created')
  )
  const abandoned = disposed
  if (!abandoned) close()
  if (!project && !abandoned) {
    await switchIntoCreated(outcome.project.id)
    if (addBuild.value) {
      frames.open({ step: 'new', projectId: outcome.project.id }, 'set_up')
    }
  }
}

async function switchIntoCreated(projectId: string) {
  const switchStore = useProjectSwitchStore()
  const reachable =
    projectsStore.available &&
    !switchStore.isSwitching &&
    projectsStore.projects.some(({ id }) => id === projectId)
  const outcome = reachable
    ? await switchStore.switchToOutcome(projectId).catch(switchFailure)
    : 'failed'
  if (outcome === 'failed') toast.error(t('projects.create.switchFailed'))
}

function switchFailure(cause: unknown): ProjectSwitchOutcome {
  if (isAbortError(cause)) return 'stayed'
  reportError(cause, {
    errorType: 'failure_switching_to_created_project',
    surface: 'workspace'
  })
  return 'failed'
}

onBeforeUnmount(() => {
  disposed = true
})

onMounted(() => {
  nameInput.value?.focus()
  if (!project) void workspaceStore.ensureMembersLoaded()
})
</script>
