import type {
  CreateProjectRequest,
  Project,
  ProjectQuota,
  UpdateProjectRequest,
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { isAccountScheduledForDeletion } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  onProjectNotFound,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  hasPendingDeploymentSwitchProject,
  takeDeploymentSwitchProject,
} from '@/platform/workspace/deploymentSwitchProject'
import { projectFailureFrom } from '@/platform/workspace/projects/projectFailure'
import type { ProjectFailure } from '@/platform/workspace/projects/projectFailure'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

export type ProjectOutcome =
  | { ok: true; project: Project }
  | { ok: false; failure: ProjectFailure }

export type CreateEntry = 'hidden' | 'allowed' | 'limit_reached' | 'frozen'

type ProjectsLoadResult = 'loaded' | 'not_available' | 'failed' | 'superseded'

const unavailable: ProjectOutcome = {
  ok: false,
  failure: { kind: 'not_available' },
}

export const useProjectsStore = defineStore('projects', () => {
  const workspaceStore = useTeamWorkspaceStore()

  const projects = shallowRef<Project[]>([])
  const projectsInUse = ref(false)
  const quota = shallowRef<ProjectQuota | null>(null)
  const available = ref(false)
  const canRunInDefaultProject = ref(true)
  const switcherOpenAsks = shallowRef(0)
  const revision = shallowRef(0)
  let latestRequest = 0
  let inFlightLoad: Promise<ProjectsLoadResult> | null = null
  let latestLoad: {
    request: number
    workspaceId: string | null
    promise: Promise<ProjectsLoadResult>
  } | null = null
  let unavailableFor: string | null = null
  let recoveringProjectId: string | null = null
  let restoringProjectId: string | null = null
  let bootRestorePending = true

  function reset() {
    projects.value = []
    projectsInUse.value = false
    quota.value = null
    available.value = false
    canRunInDefaultProject.value = true
    recoveringProjectId = null
    restoringProjectId = null
    setSelectedProjectId(undefined)
  }

  watch(
    () => workspaceStore.activeWorkspaceId,
    () => {
      latestRequest++
      inFlightLoad = null
      latestLoad = null
      unavailableFor = null
      reset()
    },
    { flush: 'sync' },
  )

  const selectedProject = computed(
    () =>
      projects.value.find(({ id }) => id === currentProjectId()) ??
      projects.value.find(({ is_default }) => is_default),
  )

  const isDefaultProjectRunRestricted = computed(
    () =>
      !canRunInDefaultProject.value &&
      selectedProject.value?.is_default === true,
  )

  /** The named project a caller who may not run in the default one can run in. */
  const runnableNamedProject = computed(() =>
    projects.value.find(({ is_default, writable }) => !is_default && writable),
  )

  function requestSwitcherOpen(): void {
    switcherOpenAsks.value++
  }

  function select(projectId: string): void {
    if (!available.value) return
    const project = projects.value.find(({ id }) => id === projectId)
    if (!project) return
    restoringProjectId = null
    setSelectedProjectId(project.is_default ? undefined : project.id)
  }

  function consumeRestoredProject(projectId: string | undefined): boolean {
    if (restoringProjectId === null || restoringProjectId !== projectId) {
      return false
    }
    restoringProjectId = null
    return true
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

  function restoreProjectAfterReload(
    workspaceId: string | null,
    loadedProjects: readonly Project[],
  ): boolean {
    const saved = takeDeploymentSwitchProject()
    if (!saved || !workspaceId || saved.workspaceId !== workspaceId) {
      return false
    }
    const target = loadedProjects.find(
      ({ id, is_default }) => id === saved.projectId && !is_default,
    )
    if (!target) return false
    restoringProjectId = target.id
    setSelectedProjectId(target.id)
    return true
  }

  function applyLoadedProjects(
    workspaceId: string | null,
    response: Awaited<ReturnType<typeof projectsApi.list>>,
  ): void {
    projects.value = response.projects
    projectsInUse.value = response.projects_in_use
    quota.value = response.quota
    // Absent from a server that predates the setting.
    const served: Partial<typeof response> = response
    canRunInDefaultProject.value = served.can_run_in_default_project ?? true
    const isFirstLoad = !available.value
    available.value = true
    revision.value++
    const canRestoreAtBoot = bootRestorePending
    bootRestorePending = false
    if (
      canRestoreAtBoot &&
      restoreProjectAfterReload(workspaceId, response.projects)
    ) {
      return
    }
    const previousId = currentProjectId()
    if (!response.projects.some(({ id }) => id === previousId)) {
      setSelectedProjectId(undefined)
    }
    // Only on landing: a later reload must not pull the user out of a default
    // project they opened to view.
    const isLanding = isFirstLoad || previousId !== currentProjectId()
    if (isLanding && isDefaultProjectRunRestricted.value) {
      setSelectedProjectId(runnableNamedProject.value?.id)
    }
  }

  function handleLoadFailure(
    cause: unknown,
    workspaceId: string | null,
    reportFailure: boolean,
  ): ProjectsLoadResult {
    if (projectFailureFrom(cause).kind === 'not_available') {
      bootRestorePending = false
      takeDeploymentSwitchProject()
      reset()
      unavailableFor = workspaceId
      return 'not_available'
    }
    if (reportFailure && !isAccountScheduledForDeletion(cause)) {
      reportError(cause, {
        errorType: 'failure_loading_projects',
        surface: 'workspace',
      })
    }
    return 'failed'
  }

  function adoptOrSupersede(
    workspaceId: string | null,
  ): Promise<ProjectsLoadResult> | 'superseded' {
    return latestLoad?.request === latestRequest &&
      latestLoad.workspaceId === workspaceId
      ? latestLoad.promise
      : 'superseded'
  }

  function load(
    options: { reportFailure?: boolean } = {},
  ): Promise<ProjectsLoadResult> {
    const { reportFailure = true } = options
    const workspaceId = workspaceStore.activeWorkspaceId
    if (workspaceId && workspaceId === unavailableFor) {
      return Promise.resolve('not_available')
    }
    const request = ++latestRequest
    const promise: Promise<ProjectsLoadResult> = (async () => {
      try {
        const response = await projectsApi.list()
        if (request !== latestRequest) {
          return await adoptOrSupersede(workspaceId)
        }
        applyLoadedProjects(workspaceId, response)
        return 'loaded'
      } catch (cause) {
        if (request !== latestRequest) {
          return await adoptOrSupersede(workspaceId)
        }
        return handleLoadFailure(cause, workspaceId, reportFailure)
      } finally {
        if (request === latestRequest) inFlightLoad = null
      }
    })()
    inFlightLoad = promise
    latestLoad = { request, workspaceId, promise }
    return promise
  }

  function ensureLoaded(
    options: { reportFailure?: boolean } = {},
  ): Promise<ProjectsLoadResult> {
    if (available.value && !hasPendingDeploymentSwitchProject()) {
      return Promise.resolve('loaded')
    }
    return inFlightLoad ?? load(options)
  }

  async function settle(
    request: Promise<Project>,
    refreshQuotaOn: ProjectFailure['kind'][],
  ): Promise<ProjectOutcome> {
    try {
      return { ok: true, project: await request }
    } catch (cause) {
      const failure = projectFailureFrom(cause)
      if (failure.kind === 'unknown' && !isAccountScheduledForDeletion(cause)) {
        reportError(cause, {
          errorType: 'failure_saving_project',
          surface: 'workspace',
        })
      }
      if (refreshQuotaOn.includes(failure.kind)) await load()
      return { ok: false, failure }
    }
  }

  async function create(
    payload: CreateProjectRequest,
  ): Promise<ProjectOutcome> {
    if (!available.value) return unavailable
    const outcome = await settle(projectsApi.create(payload), [
      'limit_reached',
      'not_available',
    ])
    if (outcome.ok) await load()
    return outcome
  }

  async function update(
    projectId: string,
    payload: UpdateProjectRequest,
  ): Promise<ProjectOutcome> {
    if (!available.value) return unavailable
    const outcome = await settle(projectsApi.update(projectId, payload), [
      'project_frozen',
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
    revision,
    createEntry,
    selectedProject,
    isDefaultProjectRunRestricted,
    runnableNamedProject,
    switcherOpenAsks,
    requestSwitcherOpen,
    load,
    ensureLoaded,
    consumeRestoredProject,
    select,
    create,
    update,
  }
})
