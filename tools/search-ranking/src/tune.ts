import { parseArgs } from 'node:util'

import { groupBy, mapValues } from 'es-toolkit'
import { z } from 'zod'

import {
  explainCoreNodeCases,
  formatTable,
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

const listQueries = (results: CaseResults) =>
  results.map(({ query }) => query).join(', ') || 'none'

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
        `${key}:${listQueries(fixed)}:${listQueries(broken)}`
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

function valueRuns(values: number[]): string {
  const runs = values.reduce<number[][]>((runs, value) => {
    const last = runs.at(-1)
    if (last && value === last[last.length - 1] + 1) last.push(value)
    else runs.push([value])
    return runs
  }, [])
  return runs
    .map((run) =>
      run.length > 1 ? `${run[0]}..${run[run.length - 1]}` : String(run[0])
    )
    .join(',')
}

function section(title: string, lines: string[], none: string): string[] {
  return [title, ...(lines.length ? lines : [`  ${none}`])]
}

function weightsSection(weights: RankWeights): string[] {
  return section(
    'Weights',
    formatTable([
      ['Weight', 'Value', ''],
      ...(Object.keys(weights) as (keyof RankWeights)[]).map((key) => [
        key,
        String(weights[key]),
        weights[key] === defaultRankWeights[key]
          ? ''
          : `was ${defaultRankWeights[key]}`
      ])
    ]),
    'none'
  )
}

function comparisonSection(results: CaseResults): string[] {
  const { fixed, broken } = changedCases(rankCoreNodeCases(), results)
  return section(
    'Against the current weights',
    formatTable([
      ['', 'Cases'],
      ['Fixes', listQueries(fixed)],
      ['Breaks', listQueries(broken)]
    ]).slice(1),
    'no change'
  )
}

function failingSection(results: CaseResults): string[] {
  const failing = results.filter(({ rank }) => rank !== 1)
  return section(
    'Failing cases',
    failing.length
      ? formatTable([
          ['Query', 'Wants', 'Rank', 'Top'],
          ...failing.map(({ query, first, rank, top }) => [
            query,
            first,
            rank === undefined ? 'not shown' : String(rank),
            top ?? 'nothing'
          ])
        ])
      : [],
    'none'
  )
}

function sweepSection(weights: RankWeights, results: CaseResults): string[] {
  const changes = sweep(weights, results)
  return section(
    'Changing one weight at a time',
    changes.length
      ? formatTable([
          ['Change', 'Fixes', 'Breaks', 'Cases'],
          ...changes.map(({ key, values, fixed, broken }) => [
            `${key}=${valueRuns(values)}`,
            String(fixed.length),
            String(broken.length),
            [
              ...fixed.map(({ query }) => `+${query}`),
              ...broken.map(({ query }) => `-${query}`)
            ].join(', ')
          ])
        ])
      : [],
    'no single change alters any case'
  )
}

function main() {
  const { values } = parseArgs({
    options: { weights: { type: 'string' }, explain: { type: 'boolean' } }
  })
  const weights = parseWeights(values.weights)
  const results = rankCoreNodeCases(weights)
  const passing = results.filter(({ rank }) => rank === 1).length
  const sections = [
    weightsSection(weights),
    [`${passing}/${results.length} cases list the preferred node first.`],
    values.weights ? comparisonSection(results) : [],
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
