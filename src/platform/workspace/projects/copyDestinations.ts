import type { Project } from '@comfyorg/ingest-types'

export function copyDestinations(projects: readonly Project[]): Project[] {
  return projects.filter(
    ({ permissions }) => permissions['project.workflow'] === 'write',
  )
}
