import { createNodeRankedSearch } from '@/platform/searchRanking/nodeRankedSearch'
import type {
  RankedResult,
  RankWeights
} from '@/platform/searchRanking/rankedSearch'

import coreNodes from './__fixtures__/coreNodeSearchRanking.json' with { type: 'json' }
import rankingCases from './__fixtures__/nodeSearchRankingCases.json' with { type: 'json' }

const shownResults = 64

const nodes = Object.entries(coreNodes.nodes).map(([name, display_name]) => ({
  name,
  display_name
}))

interface RankingCaseResult {
  query: string
  first: string
  rank: number | undefined
  top: string | undefined
}

/** Searches the pinned core nodes as the node search box does, returning the results it shows. */
export function searchCoreNodes(weights?: RankWeights) {
  const search = createNodeRankedSearch(
    nodes,
    () => coreNodes.frequencies,
    weights
  )
  return (query: string) =>
    search.search(query, shownResults).slice(0, shownResults)
}

/** Ranks every case in `nodeSearchRankingCases.json`, giving the 1-based position of its preferred node, or `undefined` when the search does not show it. */
export function rankCoreNodeCases(weights?: RankWeights): RankingCaseResult[] {
  const search = searchCoreNodes(weights)
  return rankingCases.map(({ query, first }) => {
    const names = search(query).map(({ name }) => name)
    const index = names.indexOf(first)
    return {
      query,
      first,
      rank: index === -1 ? undefined : index + 1,
      top: names[0]
    }
  })
}

const explainedResults = 5

const numericCell = /^-?\d+(\.\d+)?$/

function isNumericColumn(rows: readonly (readonly string[])[], column: number) {
  return rows.slice(1).every((row) => numericCell.test(row[column]))
}

/** Lays out rows, the first being the header, as columns padded to their widest cell, right-aligning columns of numbers. */
export function formatTable(
  rows: readonly (readonly string[])[],
  indent = '  '
): string[] {
  const widths = rows[0].map((_, column) =>
    Math.max(...rows.map((row) => row[column].length))
  )
  const numeric = widths.map((_, column) => isNumericColumn(rows, column))
  return rows.map((row) =>
    `${indent}${row
      .map((cell, column) =>
        numeric[column]
          ? cell.padStart(widths[column])
          : cell.padEnd(widths[column])
      )
      .join('  ')}`.trimEnd()
  )
}

const resultHeader = [
  '#',
  'Node',
  'Match',
  'Loose',
  'Tier',
  'Reason',
  'Uses',
  'Position',
  'Length',
  'Diff',
  'Field'
]

const round = (value: number) => String(Math.round(value * 1000) / 1000)

function resultRow(
  {
    item,
    match,
    reason,
    field,
    deprecated,
    score: [, loose, tier, tieBreak, ...rest]
  }: RankedResult<{ name: string }>,
  index: number
): string[] {
  const matched = reason !== 'unmatched'
  return [
    String(index + 1),
    item.name,
    match,
    round(loose),
    round(tier),
    matched ? `${reason}${deprecated ? ' (deprecated)' : ''}` : '-',
    round(-tieBreak),
    ...rest.map(round),
    matched ? `"${field}"` : ''
  ]
}

const caseHeading = ({ query, first, rank }: RankingCaseResult) =>
  `${rank === 1 ? '✓' : '✗'} "${query}" wants ${first} (${rank === undefined ? 'not shown' : `rank ${rank}`})`

/** Explains the top results of every ranking case: each one's score, compared column by column, and the match and tier behind it. */
export function explainCoreNodeCases(weights?: RankWeights): string {
  const search = createNodeRankedSearch(
    nodes,
    () => coreNodes.frequencies,
    weights
  )
  const legend = [
    'Results sort by Match (literal, typo, approximate), then each number left to right: lower first, except Uses, higher first.',
    'Tier comes from the weight named in Reason, plus the deprecated penalty.'
  ].join('\n')
  const cases = rankCoreNodeCases(weights).map((result) =>
    [
      caseHeading(result),
      ...formatTable([
        resultHeader,
        ...search
          .explain(result.query, shownResults)
          .slice(0, explainedResults)
          .map(resultRow)
      ])
    ].join('\n')
  )
  return [legend, ...cases].join('\n\n')
}
