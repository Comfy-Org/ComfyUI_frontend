import type { ErrorResponse } from '@comfyorg/ingest-types'

import { t } from '@/i18n'

export interface PublishRefusal {
  ok: false
  reason: 'project_content_not_publishable' | 'no_saved_version'
  message: string
}

/** The refusal a publish endpoint's error code stands for, if it has one. */
export function publishRefusalFromError({
  code
}: ErrorResponse): PublishRefusal | undefined {
  switch (code) {
    case 'project_content_not_publishable':
      return {
        ok: false,
        reason: 'project_content_not_publishable',
        message: t('projects.errors.contentNotPublishable')
      }
    case 'NO_VERSION':
    case 'NOT_FOUND':
      return {
        ok: false,
        reason: 'no_saved_version',
        message: t('shareWorkflow.noSavedVersion')
      }
  }
}
