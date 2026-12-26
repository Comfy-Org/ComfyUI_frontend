import type { ErrorResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { t } from '@/i18n'

export interface PublishRefusal {
  ok: false
  reason: 'project_content_not_publishable' | 'no_saved_version'
  message: string
}

/** The refusal a publish error code stands for. Reports a missing saved version. */
export function publishRefusalFromError(
  error: ErrorResponse,
): PublishRefusal | undefined {
  switch (error.code) {
    case 'project_content_not_publishable':
      return {
        ok: false,
        reason: 'project_content_not_publishable',
        message: t('projects.errors.contentNotPublishable'),
      }
    case 'NO_VERSION':
    case 'NOT_FOUND':
      reportError(new Error(error.message), {
        surface: 'platform',
        errorType: 'error_publishing_workflow_no_saved_version',
        tags: { code: error.code },
      })
      return {
        ok: false,
        reason: 'no_saved_version',
        message: t('shareWorkflow.noSavedVersion'),
      }
  }
}
