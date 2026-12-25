import type {
  ProjectPermissionLevel,
  ProjectPermissions,
} from '@comfyorg/ingest-types'
import { computed } from 'vue'

import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { getProjectWorkflowMeta } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { satisfiesProjectPermission } from '@/platform/workspace/projects/satisfiesProjectPermission'

export type ProjectPermissionResource = keyof ProjectPermissions

/** Reactive permission checks for the selected project or a workflow's recorded project; returns true when Projects is unavailable and fails closed when permissions are missing. */
export function useProjectPermissions() {
  const projectsStore = useProjectsStore()

  const permissions = computed<ProjectPermissions | undefined>(() =>
    projectsStore.available
      ? projectsStore.selectedProject?.permissions
      : undefined,
  )

  function can(
    resource: ProjectPermissionResource,
    required: ProjectPermissionLevel,
  ): boolean {
    if (!projectsStore.available) return true
    if (!permissions.value) return false
    return satisfiesProjectPermission(permissions.value[resource], required)
  }

  function canIn(
    projectId: string | undefined,
    resource: ProjectPermissionResource,
    required: ProjectPermissionLevel,
  ): boolean {
    if (!projectsStore.available) return true
    if (projectId === undefined) return can(resource, required)
    const project = projectsStore.projects.find(({ id }) => id === projectId)
    if (!project?.permissions) return false
    return satisfiesProjectPermission(project.permissions[resource], required)
  }

  function canWriteWorkflow(
    workflow?: { instanceId: string; isPersisted?: boolean } | null,
  ): boolean {
    if (!projectsStore.available) return true
    if (!workflow) return can('project.workflow', 'write_own')
    const meta = getProjectWorkflowMeta(workflow.instanceId)
    if (meta) return canIn(meta.projectId, 'project.workflow', 'write_own')
    if (workflow.isPersisted) {
      const defaultProject = projectsStore.projects.find(
        ({ is_default }) => is_default,
      )
      return defaultProject
        ? canIn(defaultProject.id, 'project.workflow', 'write_own')
        : false
    }
    return can('project.workflow', 'write_own')
  }

  function canDuplicateWorkflow(
    workflow?: {
      instanceId: string
      isModified?: boolean
      isTemporary?: boolean
    } | null,
  ): boolean {
    if (!projectsStore.available) return true
    if (workflow && !workflow.isModified && !workflow.isTemporary) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (meta) return canIn(meta.projectId, 'project.workflow', 'write_own')
    }
    return can('project.workflow', 'write_own')
  }

  function canCancelQueue(): boolean {
    if (!projectsStore.available) return true
    const canCancelRuns = projectsStore.selectedProject?.can_cancel_runs
    if (typeof canCancelRuns === 'boolean') return canCancelRuns
    return false
  }

  function canShareWorkflow(): boolean {
    if (!projectsStore.available) return true
    return pendingServerFact(
      'BE-29851',
      projectsStore.selectedProject?.is_default !== false,
    )
  }

  function canCancelJob(job?: { can_cancel?: boolean } | null): boolean {
    if (typeof job?.can_cancel === 'boolean') return job.can_cancel
    if (!projectsStore.available) return true
    if (projectsStore.selectedProject?.is_default) return canCancelQueue()
    return false
  }

  function canDeleteJob(job?: { can_delete?: boolean } | null): boolean {
    if (typeof job?.can_delete === 'boolean') return job.can_delete
    if (!projectsStore.available) return true
    if (projectsStore.selectedProject?.is_default) {
      return can('project.queue', 'write_own')
    }
    return false
  }

  function canModifyAsset(asset?: { can_modify?: boolean } | null): boolean {
    if (typeof asset?.can_modify === 'boolean') return asset.can_modify
    if (!projectsStore.available) return true
    return false
  }

  function canEditAssetMetadata(
    asset?: { is_immutable?: boolean; can_modify?: boolean } | null,
  ): boolean {
    if (asset?.is_immutable === true) return false
    if (typeof asset?.can_modify === 'boolean') return asset.can_modify
    if (asset?.is_immutable !== false) return false
    return canModifyAsset(asset)
  }

  return {
    permissions,
    can,
    canIn,
    canWriteWorkflow,
    canDuplicateWorkflow,
    canCancelQueue,
    canShareWorkflow,
    canCancelJob,
    canDeleteJob,
    canModifyAsset,
    canEditAssetMetadata,
  }
}
