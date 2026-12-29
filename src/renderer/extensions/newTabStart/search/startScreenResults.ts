import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import type { RecentRow } from './recentWorkflows'

const RESULT_ROWS = 5
/** Recent never takes more than this many of the rows. */
export const RECENT_RESULT_ROWS = 2

/** Something Enter or a click acts on in the results menu. */
export type StartScreenTarget =
  | { kind: 'recent'; row: RecentRow }
  | { kind: 'template'; template: TemplateInfo }
  | { kind: 'agent' }

export interface StartScreenResults {
  recent: RecentRow[]
  templates: TemplateInfo[]
  targets: StartScreenTarget[]
}

export const NO_RESULTS: StartScreenResults = {
  recent: [],
  templates: [],
  targets: [],
}

/** Groups the matches into the menu's sections: Recent, then Templates, then the agent. */
export function groupStartScreenResults({
  recent,
  templates,
  canAskAgent,
}: {
  recent: readonly RecentRow[]
  templates: readonly TemplateInfo[]
  canAskAgent: boolean
}): StartScreenResults {
  const recentRows = recent.slice(0, RECENT_RESULT_ROWS)
  const templateRows = templates.slice(0, RESULT_ROWS - recentRows.length)
  return {
    recent: recentRows,
    templates: templateRows,
    targets: [
      ...recentRows.map((row): StartScreenTarget => ({ kind: 'recent', row })),
      ...templateRows.map((template): StartScreenTarget => ({
        kind: 'template',
        template,
      })),
      ...(canAskAgent ? [{ kind: 'agent' } as const] : []),
    ],
  }
}

export function sameTarget(
  a: StartScreenTarget | null | undefined,
  b: StartScreenTarget,
): boolean {
  if (!a || a.kind !== b.kind) return false
  if (a.kind === 'template' && b.kind === 'template')
    return a.template.name === b.template.name
  if (a.kind === 'recent' && b.kind === 'recent') return a.row.key === b.row.key
  return true
}

type Translate = (
  key: string,
  values?: Record<string, number>,
  plural?: number,
) => string

/** Screen-reader summary for the open results menu. */
export function resultsAnnouncement(
  results: StartScreenResults,
  t: Translate,
): string {
  const count = results.recent.length + results.templates.length
  const canAskAgent = results.targets.some(({ kind }) => kind === 'agent')
  if (canAskAgent)
    return count
      ? t('newTabStart.resultCountOrAskAgent', { count }, count)
      : t('newTabStart.noMatchesAskAgent')
  return count
    ? t('newTabStart.resultCount', { count }, count)
    : t('newTabStart.noMatches')
}
