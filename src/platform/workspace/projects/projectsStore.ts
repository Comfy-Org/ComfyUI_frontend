import type {
  CreateProjectRequest,
  Project,
  ProjectQuota,
  UpdateProjectRequest
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { projectFailureFrom } from '@/platform/workspace/projects/projectFailure'
import {
  currentProjectId,
  onProjectNotFound,
  setSelectedProjectId
} from '@/platform/remote/ingest/selectedProject'
import type { ProjectFailure } from '@/platform/workspace/projects/projectFailure'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

export type ProjectOutcome =
  | { ok: true; project: Project }
  | { ok: false; failure: ProjectFailure }

export type CreateEntry = 'hidden' | 'allowed' | 'limit_reached' | 'frozen'

const unavailable: ProjectOutcome = {
  ok: false,
  failure: { kind: 'not_available' }
}

export const useProjectsStore = defineStore('projects', () => {
  const workspaceStore = useTeamWorkspaceStore()

  const projects = shallowRef<Project[]>([])
  const projectsInUse = ref(false)
  const quota = shallowRef<ProjectQuota | null>(null)
  const available = ref(false)
  let latestRequest = 0
  let unavailableFor: string | null = null
  let recoveringProjectId: string | null = null

  function reset() {
    projects.value = []
    projectsInUse.value = false
    quota.value = null
    available.value = false
    recoveringProjectId = null
    setSelectedProjectId(undefined)
  }

  watch(
    () => workspaceStore.activeWorkspaceId,
    () => {
      latestRequest++
      unavailableFor = null
      reset()
    },
    { flush: 'sync' }
  )

  const selectedProject = computed(
    () =>
      projects.value.find(({ id }) => id === currentProjectId()) ??
      projects.value.find(({ is_default }) => is_default)
  )

  function select(projectId: string): void {
    if (!available.value) return
    const project = projects.value.find(({ id }) => id === projectId)
    if (!project) return
    setSelectedProjectId(project.is_default ? undefined : project.id)
  }

  const createEntry = computed<CreateEntry>(() => {
    if (!available.value || !quota.value) return 'hidden'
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

  async function load(): Promise<
    'loaded' | 'not_available' | 'failed' | 'superseded'
  > {
    const workspaceId = workspaceStore.activeWorkspaceId
    if (workspaceId && workspaceId === unavailableFor) return 'not_available'
    const request = ++latestRequest
    try {
      const response = await projectsApi.list()
      if (request !== latestRequest) return 'superseded'
      projects.value = response.projects
      projectsInUse.value = response.projects_in_use
      quota.value = response.quota
      available.value = true
      if (!response.projects.some(({ id }) => id === currentProjectId())) {
        setSelectedProjectId(undefined)
      }
      return 'loaded'
    } catch (cause) {
      if (projectFailureFrom(cause).kind === 'not_available') {
        if (request !== latestRequest) return 'superseded'
        reset()
        unavailableFor = workspaceId
        return 'not_available'
      }
      reportError(cause, {
        errorType: 'failure_loading_projects',
        surface: 'workspace'
      })
      return 'failed'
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
    if (!available.value) return unavailable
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
    if (!available.value) return unavailable
    const outcome = await settle(projectsApi.update(projectId, payload), [
      'project_frozen'
    ])
    if (outcome.ok) await load()
    return outcome
  }

  function handleProjectNotFound(projectId: string): void {
    if (projectId !== currentProjectId() || recoveringProjectId === projectId) {
      return
    }
    recoveringProjectId = projectId
    void load().finally(() => {
      if (recoveringProjectId === projectId) {
        recoveringProjectId = null
      }
    })
  }

  onScopeDispose(onProjectNotFound(handleProjectNotFound))

  return {
    projects,
    projectsInUse,
    quota,
    available,
    createEntry,
    selectedProject,
    load,
    select,
    create,
    update
  }
})
