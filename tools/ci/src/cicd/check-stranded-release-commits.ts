#!/usr/bin/env tsx
import { execFileSync } from 'child_process'
import { appendFileSync } from 'fs'

import { isMainModule } from '../isMainModule'

export interface Commit {
  sha: string
  subject: string
}

export type FindingKind =
  | 'stranded-commits'
  | 'published-version-lag'
  | 'published-version-missing'
  | 'pin-lag'

export interface Finding {
  kind: FindingKind
  branch: string
  severity: 'failure' | 'notice'
  message: string
  strandedFixCount: number
}

export interface LineInput {
  branch: string
  latestTag: string
  publishedVersion: string | null
  commits: Commit[]
  justPublishedTag?: string | null
}

const FIX_SUBJECT = /\bfix(\([^)]*\))?!?:|(?:^|\]\s*)fix(?:es|ed)?\s+\S/i

export function minorLineOf(version: string): string | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())
  return match ? `${match[1]}.${match[2]}` : null
}

export function releaseBranchFor(minorLine: string): string {
  return `core/${minorLine}`
}

export function classifyCommits(commits: Commit[]): {
  fixes: Commit[]
  others: Commit[]
} {
  return {
    fixes: commits.filter((c) => FIX_SUBJECT.test(c.subject)),
    others: commits.filter((c) => !FIX_SUBJECT.test(c.subject)),
  }
}

export function evaluateLine(input: LineInput): {
  findings: Finding[]
  failed: boolean
} {
  const { branch, latestTag, publishedVersion, commits, justPublishedTag } =
    input
  const findings: Finding[] = []
  const { fixes } = classifyCommits(commits)

  if (commits.length > 0) {
    findings.push({
      kind: 'stranded-commits',
      branch,
      severity: fixes.length > 0 ? 'failure' : 'notice',
      strandedFixCount: fixes.length,
      message:
        fixes.length > 0
          ? `${fixes.length} fix commit(s) sit past ${latestTag} on ${branch} and have not shipped:\n` +
            fixes
              .map((c) => `    ${c.sha.slice(0, 10)} ${c.subject}`)
              .join('\n')
          : `${commits.length} non-fix commit(s) sit past ${latestTag} on ${branch}.`,
    })
  }

  const publishInFlight = justPublishedTag === latestTag
  const inFlightNote = publishInFlight
    ? ` ${latestTag} was released moments ago and PyPI publishing runs after that, so this is not a failure yet; the daily run re-checks.`
    : ''

  if (publishedVersion === null) {
    findings.push({
      kind: 'published-version-missing',
      branch,
      severity: publishInFlight ? 'notice' : 'failure',
      strandedFixCount: 0,
      message: `No published version found for ${branch}; cannot prove ${latestTag} reached users.${inFlightNote}`,
    })
  } else if (publishedVersion !== latestTag.replace(/^v/, '')) {
    findings.push({
      kind: 'published-version-lag',
      branch,
      severity: publishInFlight ? 'notice' : 'failure',
      strandedFixCount: 0,
      message: `${branch} is tagged ${latestTag} but the published version is ${publishedVersion}.${inFlightNote}`,
    })
  }

  return {
    findings,
    failed: findings.some((f) => f.severity === 'failure'),
  }
}

export function evaluatePin({
  pinned,
  newestOnPinnedLine,
}: {
  pinned: string
  newestOnPinnedLine: string
}): Finding | null {
  if (pinned === newestOnPinnedLine) return null
  return {
    kind: 'pin-lag',
    branch: releaseBranchFor(minorLineOf(pinned) ?? pinned),
    severity: 'failure',
    strandedFixCount: 0,
    message: `ComfyUI pins ${pinned} but ${newestOnPinnedLine} is published on that line — stable users do not have it yet.`,
  }
}

export function hasPendingBump({
  branchVersion,
  latestTag,
}: {
  branchVersion: string
  latestTag: string
}): boolean {
  return branchVersion !== latestTag.replace(/^v/, '')
}

export function shouldRequestDispatch({
  latestTag,
  branchVersion,
}: {
  latestTag: string | null
  branchVersion: string | null
}): boolean {
  if (!latestTag || !branchVersion) return false
  return !hasPendingBump({ branchVersion, latestTag })
}

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf-8' }).trim()
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`)
  return response.text()
}

export function parsePinnedVersion(requirements: string): string | null {
  const match = /^comfyui-frontend-package[=><]+(\d+\.\d+\.\d+)/m.exec(
    requirements,
  )
  return match ? match[1] : null
}

export function newestStableVersion(versions: string[]): string | null {
  const stable = versions
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => {
      const [aMaj, aMin, aPatch] = a.split('.').map(Number)
      const [bMaj, bMin, bPatch] = b.split('.').map(Number)
      return aMaj - bMaj || aMin - bMin || aPatch - bPatch
    })
  return stable.at(-1) ?? null
}

function latestTagOn(branch: string): string | null {
  try {
    return git('describe', '--tags', '--abbrev=0', `origin/${branch}`)
  } catch {
    return null
  }
}

function branchPackageVersion(branch: string): string | null {
  try {
    const pkg: unknown = JSON.parse(
      git('show', `origin/${branch}:package.json`),
    )
    if (typeof pkg === 'object' && pkg !== null && 'version' in pkg) {
      const { version } = pkg
      return typeof version === 'string' ? version : null
    }
    return null
  } catch {
    return null
  }
}

function commitsPastTag(tag: string, branch: string): Commit[] {
  const raw = git('log', `${tag}..origin/${branch}`, '--format=%H%x1f%s')
  if (!raw) return []
  return raw.split('\n').map((line) => {
    const [sha, subject] = line.split('\x1f')
    return { sha, subject }
  })
}

async function main(): Promise<void> {
  const [requirements, pypi] = await Promise.all([
    fetchText(
      'https://raw.githubusercontent.com/comfyanonymous/ComfyUI/master/requirements.txt',
    ),
    fetchText('https://pypi.org/pypi/comfyui-frontend-package/json').then(
      (t) => JSON.parse(t) as { releases: Record<string, unknown> },
    ),
  ])

  const pinned = parsePinnedVersion(requirements)
  const published = newestStableVersion(Object.keys(pypi.releases))

  if (!pinned) throw new Error('Could not read ComfyUI requirements.txt pin')
  if (!published) throw new Error('Could not read any stable PyPI version')

  const linesToCheck = [
    ...new Set([minorLineOf(pinned), minorLineOf(published)]),
  ]
    .filter((line): line is string => line !== null)
    .map(releaseBranchFor)

  console.error(`ComfyUI pin: ${pinned}`)
  console.error(`PyPI latest: ${published}`)
  console.error(`Checking: ${linesToCheck.join(', ')}\n`)

  const justPublishedTag = process.env.RELEASE_TAG?.trim() || null

  const allFindings: Finding[] = []

  for (const branch of linesToCheck) {
    git('fetch', 'origin', `${branch}:refs/remotes/origin/${branch}`, '--tags')
    const latestTag = latestTagOn(branch)
    if (!latestTag) {
      console.error(`${branch}: no tag found, skipping`)
      continue
    }

    const minor = branch.replace('core/', '')
    const publishedOnLine = newestStableVersion(
      Object.keys(pypi.releases).filter((v) => minorLineOf(v) === minor),
    )
    const { findings } = evaluateLine({
      branch,
      latestTag,
      publishedVersion: publishedOnLine,
      commits: commitsPastTag(latestTag, branch),
      justPublishedTag,
    })
    allFindings.push(...findings)
  }

  const pinnedLine = minorLineOf(pinned)
  const newestOnPinnedLine = newestStableVersion(
    Object.keys(pypi.releases).filter((v) => minorLineOf(v) === pinnedLine),
  )
  if (newestOnPinnedLine) {
    const pinFinding = evaluatePin({ pinned, newestOnPinnedLine })
    if (pinFinding) allFindings.push(pinFinding)
  }

  if (allFindings.length === 0) {
    console.error('All consumed release lines are fully shipped.')
    return
  }

  for (const finding of allFindings) {
    const label = finding.severity === 'failure' ? 'FAIL' : 'note'
    console.error(`[${label}] ${finding.message}`)
  }

  const strandedPinnedLine = allFindings.find(
    (f) => f.kind === 'stranded-commits' && f.severity === 'failure',
  )
  if (process.env.GITHUB_OUTPUT && strandedPinnedLine) {
    const { branch } = strandedPinnedLine
    const latestTag = latestTagOn(branch)
    const branchVersion = branchPackageVersion(branch)

    if (shouldRequestDispatch({ latestTag, branchVersion })) {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `needs_patch_branch=${branch}\n`,
      )
    } else if (!latestTag || !branchVersion) {
      console.error(
        `Could not read ${!latestTag ? 'the newest tag' : 'package.json'} for ` +
          `${branch}; cannot prove a bump is not already pending, so not ` +
          `requesting a dispatch.`,
      )
    } else {
      console.error(
        `${branch} is at ${branchVersion} but its newest tag is ${latestTag}: a ` +
          `bump already landed and was never released. Recover that release ` +
          `rather than cutting another patch; not requesting a dispatch.`,
      )
    }
  }

  if (allFindings.some((f) => f.severity === 'failure')) {
    process.exitCode = 1
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
