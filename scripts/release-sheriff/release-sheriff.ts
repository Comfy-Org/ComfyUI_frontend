import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { isGitHubLogin, isRecord, resolveReleaseSheriff } from './datadog.ts'

export interface PullRequestSummary {
  number: number
  title: string
  isDraft: boolean
  headRefName: string
  labels: { name: string }[]
  assignees: { login: string }[]
  reviewRequests: { login?: string }[]
  latestReviews: { author: { login: string } | null }[]
  reviewDecision: string | null
  author: { login: string } | null
}

function warn(message: string) {
  process.stderr.write(`::warning::${message}\n`)
}

const SHERIFF_CONFIG_PATH = '.github/release-sheriff.json'

export function loadBackupReviewer() {
  const raw = readFileSync(
    new URL(`../../${SHERIFF_CONFIG_PATH}`, import.meta.url),
    'utf8',
  )
  const config: unknown = JSON.parse(raw)
  const backup =
    isRecord(config) && typeof config.backupReviewer === 'string'
      ? config.backupReviewer.trim()
      : undefined
  if (!isGitHubLogin(backup)) {
    throw new Error(`${SHERIFF_CONFIG_PATH} must name a valid backupReviewer.`)
  }
  return backup
}

export function selectBackupReviewer(
  sheriff: string,
  backup: string,
  nextSheriff: string | undefined,
) {
  if (backup.toLowerCase() !== sheriff.toLowerCase()) return backup
  if (nextSheriff && nextSheriff.toLowerCase() !== sheriff.toLowerCase()) {
    return nextSheriff
  }
  throw new Error(
    'Set a different backupReviewer or add a mapped next responder to the Datadog schedule.',
  )
}

const VERSION_BUMP_BRANCH = /^version-bump-\d+\.\d+\.\d+/
const BACKPORT_TITLE = '[backport'

const AUTOMATION_AUTHORS = [
  'app/dependabot',
  'app/cloud-code-bot',
  'comfy-pr-bot',
]

export function isSheriffPr(pr: PullRequestSummary): boolean {
  const labels = pr.labels.map((label) => label.name.toLowerCase())
  return (
    labels.includes('backport') ||
    pr.title.toLowerCase().startsWith(BACKPORT_TITLE) ||
    labels.includes('release') ||
    VERSION_BUMP_BRANCH.test(pr.headRefName) ||
    AUTOMATION_AUTHORS.includes(pr.author?.login ?? '')
  )
}

export interface SheriffAction {
  number: number
  assign: boolean
  requestReview: boolean
  reviewer: string | null
}

export function planActions(
  prs: PullRequestSummary[],
  sheriffLogin: string,
  standby: string | null = null,
): SheriffAction[] {
  const normalized = sheriffLogin.toLowerCase()

  return prs.flatMap((pr) => {
    if (pr.isDraft || !isSheriffPr(pr)) return []

    const assign = pr.assignees.length === 0
    const reviewer =
      pr.author?.login.toLowerCase() === normalized ? standby : sheriffLogin
    const normalizedReviewer = reviewer?.toLowerCase()
    const requestReview =
      reviewer !== null &&
      pr.reviewRequests.length === 0 &&
      pr.reviewDecision !== 'APPROVED' &&
      pr.author?.login.toLowerCase() !== normalizedReviewer &&
      !pr.latestReviews.some(
        (review) => review.author?.login.toLowerCase() === normalizedReviewer,
      )

    return assign || requestReview
      ? [{ number: pr.number, assign, requestReview, reviewer }]
      : []
  })
}

const PR_FIELDS =
  'number,title,isDraft,headRefName,labels,assignees,reviewRequests,latestReviews,reviewDecision,author'

const QUERY_LIMIT = 100

function gh(args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf8' })
}

function ghWithRetry(args: string[], retries = 3): string {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return gh(args)
    } catch (err) {
      if (attempt === retries) throw err
      const delayMs = 2000 * attempt
      warn(
        `gh command failed (attempt ${attempt}/${retries}), retrying in ${delayMs}ms: ${String(err)}`,
      )
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs)
    }
  }
  throw new Error('unreachable')
}

function ghPrList(selector: string[]): PullRequestSummary[] {
  const fixed = [
    'pr',
    'list',
    '--state',
    'open',
    '--limit',
    String(QUERY_LIMIT),
    '--json',
  ]
  const prs = JSON.parse(
    ghWithRetry([...fixed, PR_FIELDS, ...selector]),
  ) as PullRequestSummary[]
  if (prs.length === QUERY_LIMIT) {
    warn(
      `Candidate query "${selector.join(' ')}" returned ${QUERY_LIMIT} results and may be truncated.`,
    )
  }
  return prs
}

function collectCandidatePrs(): PullRequestSummary[] {
  const found = [
    ...ghPrList(['--label', 'backport']),
    ...ghPrList(['--label', 'Release']),
    ...ghPrList(['--search', 'backport in:title']),
    ...ghPrList(['--search', 'head:version-bump-']),
    ...AUTOMATION_AUTHORS.flatMap((author) =>
      ghPrList(['--search', `author:${author}`]),
    ),
  ]
  const byNumber = new Map(found.map((pr) => [pr.number, pr]))
  return [...byNumber.values()]
}

function summary(line: string) {
  const file = process.env.GITHUB_STEP_SUMMARY
  if (file) appendFileSync(file, `${line}\n`)
}

export function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function output(key: string, value: string) {
  const file = process.env.GITHUB_OUTPUT
  if (file) {
    appendFileSync(file, `${key}<<__EOF__\n${singleLine(value)}\n__EOF__\n`)
  }
}

const MUTATION_ATTEMPTS = 2

function ghPost(path: string, field: string): boolean {
  try {
    ghWithRetry(
      ['api', '--method', 'POST', path, '-f', field, '--silent'],
      MUTATION_ATTEMPTS,
    )
    return true
  } catch {
    return false
  }
}

export function assigneeAccepted(response: unknown, login: string): boolean {
  if (!isRecord(response) || !Array.isArray(response.assignees)) return false
  return response.assignees.some(
    (assignee) =>
      isRecord(assignee) &&
      typeof assignee.login === 'string' &&
      assignee.login.toLowerCase() === login.toLowerCase(),
  )
}

function ghAssign(path: string, login: string): boolean {
  try {
    const response: unknown = JSON.parse(
      ghWithRetry(
        ['api', '--method', 'POST', path, '-f', `assignees[]=${login}`],
        MUTATION_ATTEMPTS,
      ),
    )
    return assigneeAccepted(response, login)
  } catch {
    return false
  }
}

function assignSheriff(
  repo: string,
  { number }: SheriffAction,
  sheriff: string,
): boolean {
  const path = `repos/${repo}/issues/${number}/assignees`
  if (ghAssign(path, sheriff)) {
    summary(`- Assigned #${number}`)
    return true
  }
  warn(`Could not confirm #${number} was assigned to ${sheriff}`)
  return false
}

function requestReviewFrom(
  repo: string,
  { number }: SheriffAction,
  reviewer: string,
): boolean {
  const path = `repos/${repo}/pulls/${number}/requested_reviewers`
  if (ghPost(path, `reviewers[]=${reviewer}`)) {
    summary(`- Requested review from \`${reviewer}\` on #${number}`)
    return true
  }
  warn(`Could not request review from ${reviewer} on #${number}`)
  return false
}

export function reportUnhandled(unhandled: string[]) {
  if (unhandled.length === 0) return
  output(
    'degraded',
    `${unhandled.join('; ')}. Cause not established: GitHub drops an assignee ` +
      'without push access and rejects a non-collaborator reviewer, but a ' +
      'failed or unreadable API call is indistinguishable here.',
  )
  process.exitCode = 1
}

export function runAssignment(repo: string, sheriff: string, standby: string) {
  const actions = planActions(collectCandidatePrs(), sheriff, standby)
  summary(`### Release sheriff: \`${sheriff}\` (via Datadog)`)
  if (actions.length === 0) {
    summary('Nothing to do — every candidate PR already has an owner.')
    return
  }

  const unhandled = actions.flatMap((action) => {
    const failures: string[] = []
    if (action.assign && !assignSheriff(repo, action, sheriff)) {
      failures.push(
        `#${action.number} is not confirmed assigned to \`${sheriff}\``,
      )
    }
    const reviewer = action.requestReview ? action.reviewer : null
    if (reviewer && !requestReviewFrom(repo, action, reviewer)) {
      failures.push(
        `#${action.number} has no confirmed review request for \`${reviewer}\``,
      )
    }
    return failures
  })
  reportUnhandled(unhandled)
}

async function main() {
  try {
    const { sheriff, nextSheriff } = await resolveReleaseSheriff(process.env)
    if (process.argv[2] === '--login') {
      process.stdout.write(`${sheriff}\n`)
      return
    }
    const repo = process.env.GH_REPO
    if (!repo) throw new Error('GH_REPO is required.')
    const backup = selectBackupReviewer(
      sheriff,
      loadBackupReviewer(),
      nextSheriff,
    )
    runAssignment(repo, sheriff, backup)
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Release sheriff lookup failed.'
    warn(singleLine(message))
    output('degraded', message)
    process.exitCode = 1
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
