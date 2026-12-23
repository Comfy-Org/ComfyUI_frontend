import type { Project } from '@comfyorg/ingest-types'

import { t } from '@/i18n'

export function projectLabel(project: Pick<Project, 'name' | 'is_default'>) {
  return project.is_default ? t('projects.switcher.defaultName') : project.name
}
