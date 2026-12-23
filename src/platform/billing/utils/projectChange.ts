import type { PlanProjectChange } from '@comfyorg/ingest-types'

export function hasProjectChange(change: PlanProjectChange | undefined) {
  return (
    !!change &&
    (change.freezes_projects.length > 0 || change.over_project_limit)
  )
}
