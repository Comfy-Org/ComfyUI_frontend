import { i18n, t } from '@/i18n'

import { formatEditedAgo } from './search/recentWorkflows'
import type { RecentWorkflowRow } from './search/recentWorkflows'

function editedLabel(editedAt: number): string {
  const time = formatEditedAgo(editedAt, {
    now: Date.now(),
    justNow: t('newTabStart.justNow'),
    locale: i18n.global.locale.value
  })
  return t('newTabStart.editedAgo', { time })
}

/** "Edited 12m ago", "Open · Edited 12m ago", or "Open" for an unsaved open tab. */
export function recentLabel(row: RecentWorkflowRow): string {
  if (!row.open) return editedLabel(row.editedAt)
  if (row.unsaved) return t('newTabStart.openInTab')
  return `${t('newTabStart.openInTab')} · ${editedLabel(row.editedAt)}`
}
