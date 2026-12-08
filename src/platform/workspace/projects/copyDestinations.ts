import type { Project } from '@comfyorg/ingest-types'

/**
 * Projects a sidebar workflow can be copied into. Sidebar files live in the
 * default project, so it is never a destination.
 */
export function copyDestinations(projects: readonly Project[]): Project[] {
  return projects.filter(
    (project) =>
      !project.is_default &&
      project.writable &&
      project.permissions['project.workflow'] === 'write'
  )
}
