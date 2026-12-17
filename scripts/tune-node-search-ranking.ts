import { parseArgs } from 'node:util'

import { rankCoreNodeCases } from '../src/services/nodeSearchRanking'
import type { RankWeights } from '../src/utils/rankedSearch'
import { defaultRankWeights } from '../src/utils/rankedSearch'

type CaseResults = ReturnType<typeof rankCoreNodeCases>

const sweptValues = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

function parseWeights(json: string | undefined): RankWeights {
  const overrides: unknown = JSON.parse(json ?? '{}')
  if (typeof overrides !== 'object' || overrides === null)
    throw new Error('--weights must be a JSON object')
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in defaultRankWeights))
      throw new Error(
        `Unknown weight "${key}"; known weights: ${Object.keys(defaultRankWeights).join(', ')}`
      )
    if (typeof value !== 'number')
      throw new Error(`Weight "${key}" must be a number`)
  }
  return { ...defaultRankWeights, ...overrides }
}

const passes = (results: CaseResults) =>
  new Set(results.filter(({ rank }) => rank === 1).map(({ query }) => query))

function changedCases(before: CaseResults, after: CaseResults) {
  const passedBefore = passes(before)
  const passedAfter = passes(after)
  return {
    fixed: after.filter(
      ({ query }) => passedAfter.has(query) && !passedBefore.has(query)
    ),
    broken: after.filter(
      ({ query }) => passedBefore.has(query) && !passedAfter.has(query)
    )
  }
}

const describeCase = ({ query, first, rank, top }: CaseResults[number]) =>
  `"${query}" wants ${first}: ${rank === undefined ? 'not shown' : `rank ${rank}`}, top is ${top ?? 'nothing'}`

const quoteQueries = (results: CaseResults) =>
  results.length ? results.map(({ query }) => `"${query}"`).join(', ') : 'none'

function sweep(weights: RankWeights, baseline: CaseResults) {
  const outcomes = new Map<
    string,
    {
      key: keyof RankWeights
      values: number[]
      fixed: CaseResults
      broken: CaseResults
    }
  >()
  for (const key of Object.keys(weights) as (keyof RankWeights)[])
    for (const value of sweptValues.filter((value) => value !== weights[key])) {
      const { fixed, broken } = changedCases(
        baseline,
        rankCoreNodeCases({ ...weights, [key]: value })
      )
      if (!fixed.length && !broken.length) continue
      const outcome = `${key}:${quoteQueries(fixed)}:${quoteQueries(broken)}`
      const existing = outcomes.get(outcome)
      if (existing) existing.values.push(value)
      else outcomes.set(outcome, { key, values: [value], fixed, broken })
    }
  return [...outcomes.values()].sort(
    (a, b) =>
      Number(a.broken.length > 0) - Number(b.broken.length > 0) ||
      b.fixed.length - b.broken.length - (a.fixed.length - a.broken.length)
  )
}

function main() {
  const { values } = parseArgs({ options: { weights: { type: 'string' } } })
  const weights = parseWeights(values.weights)
  const current = rankCoreNodeCases()
  const results = rankCoreNodeCases(weights)
  const failing = results.filter(({ rank }) => rank !== 1)
  const lines = [
    `Weights: ${JSON.stringify(weights)}`,
    `${results.length - failing.length}/${results.length} cases list the preferred node first.`
  ]
  if (values.weights) {
    const { fixed, broken } = changedCases(current, results)
    lines.push(
      `Against the current weights: fixes ${quoteQueries(fixed)}; breaks ${quoteQueries(broken)}.`
    )
  }
  lines.push(
    '',
    'Failing cases:',
    ...(failing.length
      ? failing.map((result) => `  ${describeCase(result)}`)
      : ['  none'])
  )
  const changes = sweep(weights, results)
  lines.push(
    '',
    'Changing one weight at a time:',
    ...(changes.length
      ? changes.map(
          ({ key, values, fixed, broken }) =>
            `  ${key}=${values.join('|')}: fixes ${quoteQueries(fixed)}; breaks ${quoteQueries(broken)}`
        )
      : ['  no single change alters any case'])
  )
  process.stdout.write(`${lines.join('\n')}\n`)
}

main()
