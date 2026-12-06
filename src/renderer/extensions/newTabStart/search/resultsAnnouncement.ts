import type { StartScreenResults } from './startScreenResults'

type Translate = (
  key: string,
  values?: Record<string, number>,
  plural?: number
) => string

/** What screen readers hear about the open results: the match count, and whether the agent row is there to fall back on. */
export function resultsAnnouncement(
  results: StartScreenResults,
  t: Translate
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
