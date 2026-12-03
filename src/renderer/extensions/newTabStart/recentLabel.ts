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

/**
 * The status of a recent workflow: "Edited 12m ago"; for one open in
 * another tab "Open · Edited 12m ago", or just "Open" when never saved.
 */
export function recentLabel(row: RecentWorkflowRow): string {
  if (!row.open) return editedLabel(row.editedAt)
  if (row.unsaved) return t('newTabStart.openInTab')
  return `${t('newTabStart.openInTab')} · ${editedLabel(row.editedAt)}`
}
