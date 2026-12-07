import type {
  CreateProjectRequest,
  Project,
  ProjectQuota,
  UpdateProjectRequest
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { projectFailureFrom } from '@/platform/workspace/projects/projectFailure'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import type { ProjectFailure } from '@/platform/workspace/projects/projectFailure'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useWorkspaceAuthStore } from '@/platform/workspace/stores/workspaceAuthStore'

export type ProjectOutcome =
  | { ok: true; project: Project }
  | { ok: false; failure: ProjectFailure }

export type CreateEntry = 'hidden' | 'allowed' | 'limit_reached' | 'frozen'

const unavailable: ProjectOutcome = {
  ok: false,
  failure: { kind: 'not_available' }
}

export const useProjectsStore = defineStore('projects', () => {
  const { flags } = useFeatureFlags()
  const workspaceStore = useTeamWorkspaceStore()
  const workspaceAuthStore = useWorkspaceAuthStore()

  const projects = shallowRef<Project[]>([])
  const projectsInUse = ref(false)
  const quota = shallowRef<ProjectQuota | null>(null)
  const selectedProjectId = ref<string | undefined>()

  watch(selectedProjectId, setSelectedProjectId, {
    immediate: true,
    flush: 'sync'
  })

  let latestRequest = 0

  watch(
    () => workspaceStore.activeWorkspaceId,
    () => {
      latestRequest++
      projects.value = []
      projectsInUse.value = false
      quota.value = null
      selectedProjectId.value = undefined
    },
    { flush: 'sync' }
  )

  watch(
    () => workspaceAuthStore.currentWorkspace?.id,
    (_, previous) => {
      if (previous) selectedProjectId.value = undefined
    },
    { flush: 'sync' }
  )

  watch(
    () => flags.projectsEnabled,
    (enabled) => {
      if (!enabled) selectedProjectId.value = undefined
    },
    { flush: 'sync' }
  )

  const selectedProject = computed(
    () =>
      projects.value.find(({ id }) => id === selectedProjectId.value) ??
      projects.value.find(({ is_default }) => is_default)
  )

  function select(projectId: string): void {
    const project = projects.value.find(({ id }) => id === projectId)
    if (!project) return
    selectedProjectId.value = project.is_default ? undefined : project.id
  }

  const createEntry = computed<CreateEntry>(() => {
    if (!flags.projectsEnabled || !quota.value) return 'hidden'
    if (quota.value.can_create) return 'allowed'
    switch (quota.value.denied_reasons?.can_create) {
      case 'limit_reached':
        return 'limit_reached'
      case 'frozen':
        return 'frozen'
      default:
        return 'hidden'
    }
  })

  async function load(): Promise<void> {
    if (!flags.projectsEnabled) return
    const request = ++latestRequest
    try {
      const response = await projectsApi.list()
      if (request !== latestRequest) return
      projects.value = response.projects
      projectsInUse.value = response.projects_in_use
      quota.value = response.quota
      if (!response.projects.some(({ id }) => id === selectedProjectId.value)) {
        selectedProjectId.value = undefined
      }
    } catch (cause) {
      if (
        request === latestRequest &&
        projectFailureFrom(cause).kind === 'not_available'
      ) {
        selectedProjectId.value = undefined
      }
      reportError(cause, {
        errorType: 'failure_loading_projects',
        surface: 'workspace'
      })
    }
  }

  async function settle(
    request: Promise<Project>,
    refreshQuotaOn: ProjectFailure['kind'][]
  ): Promise<ProjectOutcome> {
    try {
      return { ok: true, project: await request }
    } catch (cause) {
      const failure = projectFailureFrom(cause)
      if (failure.kind === 'unknown') {
        reportError(cause, {
          errorType: 'failure_saving_project',
          surface: 'workspace'
        })
      }
      if (refreshQuotaOn.includes(failure.kind)) await load()
      return { ok: false, failure }
    }
  }

  async function create(
    payload: CreateProjectRequest
  ): Promise<ProjectOutcome> {
    if (!flags.projectsEnabled) return unavailable
    const outcome = await settle(projectsApi.create(payload), [
      'limit_reached',
      'not_available'
    ])
    if (outcome.ok) await load()
    return outcome
  }

  async function update(
    projectId: string,
    payload: UpdateProjectRequest
  ): Promise<ProjectOutcome> {
    if (!flags.projectsEnabled) return unavailable
    const outcome = await settle(projectsApi.update(projectId, payload), [
      'project_frozen'
    ])
    if (outcome.ok) await load()
    return outcome
  }

  return {
    projects,
    projectsInUse,
    quota,
    createEntry,
    selectedProject,
    load,
    select,
    create,
    update
  }
})
