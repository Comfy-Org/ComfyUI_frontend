import { parseArgs } from 'node:util'

import { groupBy, mapValues } from 'es-toolkit'
import { z } from 'zod'

import {
  explainCoreNodeCases,
  rankCoreNodeCases
} from '../../../src/platform/searchRanking/nodeRankingCases'
import type { RankWeights } from '../../../src/platform/searchRanking/rankedSearch'
import { defaultRankWeights } from '../../../src/platform/searchRanking/rankedSearch'

type CaseResults = ReturnType<typeof rankCoreNodeCases>

const sweptValues = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

const weightOverrides = z
  .object(mapValues(defaultRankWeights, () => z.number().optional()))
  .strict()

function parseWeights(json: string | undefined): RankWeights {
  return {
    ...defaultRankWeights,
    ...weightOverrides.parse(JSON.parse(json ?? '{}'))
  }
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

type WeightChange = ReturnType<typeof changedCases> & {
  key: keyof RankWeights
  value: number
}

function singleWeightChanges(
  weights: RankWeights,
  baseline: CaseResults
): WeightChange[] {
  return (Object.keys(weights) as (keyof RankWeights)[]).flatMap((key) =>
    sweptValues
      .filter((value) => value !== weights[key])
      .map((value) => ({
        key,
        value,
        ...changedCases(
          baseline,
          rankCoreNodeCases({ ...weights, [key]: value })
        )
      }))
      .filter(({ fixed, broken }) => fixed.length || broken.length)
  )
}

function sweep(weights: RankWeights, baseline: CaseResults) {
  const groups = Object.values(
    groupBy(
      singleWeightChanges(weights, baseline),
      ({ key, fixed, broken }) =>
        `${key}:${quoteQueries(fixed)}:${quoteQueries(broken)}`
    )
  ).map((changes) => ({
    ...changes[0],
    values: changes.map(({ value }) => value)
  }))
  return groups.sort(
    (a, b) =>
      Number(a.broken.length > 0) - Number(b.broken.length > 0) ||
      b.fixed.length - b.broken.length - (a.fixed.length - a.broken.length)
  )
}

function listOrNone(lines: string[], none: string): string[] {
  return lines.length ? lines : [`  ${none}`]
}

function failingSection(results: CaseResults): string[] {
  return [
    'Failing cases:',
    ...listOrNone(
      results
        .filter(({ rank }) => rank !== 1)
        .map((result) => `  ${describeCase(result)}`),
      'none'
    )
  ]
}

function sweepSection(weights: RankWeights, results: CaseResults): string[] {
  return [
    'Changing one weight at a time:',
    ...listOrNone(
      sweep(weights, results).map(
        ({ key, values, fixed, broken }) =>
          `  ${key}=${values.join('|')}: fixes ${quoteQueries(fixed)}; breaks ${quoteQueries(broken)}`
      ),
      'no single change alters any case'
    )
  ]
}

function comparisonLine(results: CaseResults): string {
  const { fixed, broken } = changedCases(rankCoreNodeCases(), results)
  return `Against the current weights: fixes ${quoteQueries(fixed)}; breaks ${quoteQueries(broken)}.`
}

function main() {
  const { values } = parseArgs({
    options: { weights: { type: 'string' }, explain: { type: 'boolean' } }
  })
  const weights = parseWeights(values.weights)
  const results = rankCoreNodeCases(weights)
  const passing = results.filter(({ rank }) => rank === 1).length
  const sections = [
    [
      `Weights: ${JSON.stringify(weights)}`,
      `${passing}/${results.length} cases list the preferred node first.`,
      ...(values.weights ? [comparisonLine(results)] : [])
    ],
    failingSection(results),
    sweepSection(weights, results),
    values.explain ? [explainCoreNodeCases(weights)] : []
  ]
  process.stdout.write(
    `${sections
      .filter((lines) => lines.length)
      .map((lines) => lines.join('\n'))
      .join('\n\n')}\n`
  )
}

main()
