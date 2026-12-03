import { i18n, t } from '@/i18n'

import { formatEditedAgo } from './recentWorkflows'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

function editedLabel(editedAt: number): string {
  const time = formatEditedAgo(editedAt, {
    now: Date.now(),
    justNow: t('blankCanvasAgent.justNow'),
    locale: i18n.global.locale.value
  })
  return t('blankCanvasAgent.editedAgo', { time })
}

/**
 * The status on a recent workflow row: "Edited 12m ago", or for one already
 * open in another tab "Open · Edited 12m ago", or just "Open" if unsaved.
 */
export function recentLabel(row: SavedWorkflowRow): string {
  if (!row.open) return editedLabel(row.editedAt)
  if (row.workflow?.isTemporary) return t('blankCanvasAgent.openInTab')
  return `${t('blankCanvasAgent.openInTab')} · ${editedLabel(row.editedAt)}`
}
