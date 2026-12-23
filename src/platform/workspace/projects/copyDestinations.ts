import type { Project } from '@comfyorg/ingest-types'

/** Projects the caller may add workflows to. */
export function copyDestinations(projects: readonly Project[]): Project[] {
  return projects.filter(
    ({ permissions }) => permissions['project.workflow'] === 'write',
  )
}
