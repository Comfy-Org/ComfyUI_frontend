#!/usr/bin/env tsx
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  COVERAGE_METADATA_FILE,
  readCoverageMetadata,
} from '../coverage-metadata'
import { isMainModule } from '../isMainModule'
import { setOutput } from './actions-output'
import { fetchGitHubJson, isRecord } from './github-rest'

const CURRENT_DIR = 'temp/e2e-coverage'
const BASELINE_DIR = 'temp/e2e-coverage-baseline'

export type CommitRelation =
  | 'ahead'
  | 'behind'
  | 'diverged'
  | 'identical'
  | 'unknown'

export type Compare = (base: string, head: string) => Promise<CommitRelation>

export interface E2eCoverageShas {
  current: string | null
  baseline: string | null
}

export interface Withheld {
  target: 'current' | 'baseline'
  reason: string
}

export interface E2eOrder {
  usable: boolean
  withheld: Withheld[]
}

function ordered(): E2eOrder {
  return { usable: true, withheld: [] }
}

function withholding(target: Withheld['target'], reason: string): E2eOrder {
  return { usable: false, withheld: [{ target, reason }] }
}

export async function orderE2eCoverage(
  { current, baseline }: E2eCoverageShas,
  headSha: string,
  compare: Compare,
): Promise<E2eOrder> {
  if (current !== null && current !== headSha) {
    const toHead = await compare(current, headSha)
    if (toHead === 'unknown') {
      return withholding(
        'current',
        `E2E coverage at ${current} could not be ordered against this commit`,
      )
    }
    if (toHead !== 'ahead') {
      return withholding(
        'current',
        `E2E coverage was measured on ${current}, which this commit does not contain`,
      )
    }
  }

  if (baseline === null) return ordered()

  if (current === null) {
    return withholding(
      'baseline',
      `E2E coverage names no commit to order against baseline ${baseline}`,
    )
  }

  const rereadsTheSteadyStateMeasurement = baseline === current
  if (rereadsTheSteadyStateMeasurement) return ordered()

  const toCurrent = await compare(baseline, current)
  if (toCurrent === 'unknown') {
    return withholding(
      'baseline',
      `E2E baseline ${baseline} could not be ordered against ${current}`,
    )
  }
  if (toCurrent !== 'ahead') {
    return withholding(
      'baseline',
      `E2E baseline ${baseline} is not behind ${current}`,
    )
  }

  return ordered()
}

function sourceShaIn(dir: string): string | null {
  return (
    readCoverageMetadata(join(dir, COVERAGE_METADATA_FILE))?.sourceSha ?? null
  )
}

function isRelation(value: unknown): value is CommitRelation {
  return (
    value === 'ahead' ||
    value === 'behind' ||
    value === 'diverged' ||
    value === 'identical'
  )
}

function githubCompare(repository: string): Compare {
  async function compare(base: string, head: string): Promise<CommitRelation> {
    try {
      const comparison = await fetchGitHubJson(
        `/repos/${repository}/compare/${base}...${head}`,
      )
      const status = isRecord(comparison) ? comparison.status : undefined
      return isRelation(status) ? status : 'unknown'
    } catch (error) {
      process.stdout.write(
        `::warning::Could not order ${base} against ${head}: ${error instanceof Error ? error.message : String(error)}\n`,
      )
      return 'unknown'
    }
  }

  return compare
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY
  const headSha = process.env.HEAD_SHA
  if (!repository || !headSha) {
    throw new Error('GITHUB_REPOSITORY and HEAD_SHA are required.')
  }

  const directories: Record<Withheld['target'], string> = {
    current: CURRENT_DIR,
    baseline: BASELINE_DIR,
  }

  const { usable, withheld } = await orderE2eCoverage(
    { current: sourceShaIn(CURRENT_DIR), baseline: sourceShaIn(BASELINE_DIR) },
    headSha,
    githubCompare(repository),
  )

  for (const { target, reason } of withheld) {
    const directory = directories[target]
    process.stdout.write(
      `::warning::${reason}; withholding ${directory} from this report.\n`,
    )
    rmSync(directory, { recursive: true, force: true })
  }

  setOutput('usable', String(usable))
}

if (isMainModule(import.meta.url)) {
  await main()
}
