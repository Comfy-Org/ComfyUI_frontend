import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const REQUIRED_APPROVALS = 2
const APPROVER_ROLES = ['admin', 'maintain', 'write']
const AUTOMATION_AUTHORS = ['dependabot[bot]']
const MACHINE_REVIEWER = /bot$|^comfy-cursor-approver$/i
const GITHUB_DIRECTORY_NOTICE =
  'This PR changes .github/ or has too many files to check, so this check fails until the approvals are in. A maintainer must re-run it after the second approval.'
const FULL_SHA = /^[0-9a-f]{40}$/

interface Account {
  login: string
  type: string
}

interface PullRequest {
  number: number
  user: Account | null
  head: { sha: string }
  changed_files: number
}

export interface ChangedFile {
  filename: string
  previous_filename?: string
}

export interface Review {
  user: Account | null
  state: string
  commit_id: string | null
}

interface Access {
  permission: string
  role_name: string
}

interface QueueRef {
  ref: string
  object: { sha: string }
}

export interface GitHubReader {
  pullRequest: (number: number) => PullRequest
  reviews: (number: number) => Review[]
  files: (number: number) => ChangedFile[]
  access: (login: string) => Access
  queueRefs: (base: string) => QueueRef[]
  isMerged: (sha: string, base: string) => boolean
}

type Verdict =
  | { kind: 'exempt'; number: number; author: string }
  | { kind: 'outside'; number: number; author: string; approvers: string[] }

export type GateEvent =
  | { kind: 'pull-request'; number: number }
  | { kind: 'merge-group'; headSha: string; base: string }

function isSatisfied(verdict: Verdict): boolean {
  return (
    verdict.kind === 'exempt' || verdict.approvers.length >= REQUIRED_APPROVALS
  )
}

function hasWriteAccess({ permission }: Access): boolean {
  return permission === 'admin' || permission === 'write'
}

function isInsideAuthor(author: Account, github: GitHubReader): boolean {
  if (AUTOMATION_AUTHORS.includes(author.login)) return true
  return author.type === 'User' && hasWriteAccess(github.access(author.login))
}

function isPerson({ login, type }: Account): boolean {
  return type === 'User' && !MACHINE_REVIEWER.test(login)
}

function approversAtHead(reviews: Review[], headSha: string): string[] {
  const latest = new Map<string, Review>()
  for (const review of reviews) {
    if (!review.user || !isPerson(review.user)) continue
    if (review.state === 'COMMENTED' || review.state === 'PENDING') continue
    latest.set(review.user.login, review)
  }
  return [...latest]
    .filter(
      ([, { state, commit_id }]) =>
        state === 'APPROVED' && commit_id === headSha,
    )
    .map(([login]) => login)
}

function evaluatePullRequest(number: number, github: GitHubReader): Verdict {
  const { user, head } = github.pullRequest(number)
  const author = user?.login ?? 'ghost'
  if (user && isInsideAuthor(user, github)) {
    return { kind: 'exempt', number, author }
  }
  const approvers = approversAtHead(github.reviews(number), head.sha).filter(
    (login) => APPROVER_ROLES.includes(github.access(login).role_name),
  )
  return { kind: 'outside', number, author, approvers }
}

function mayChangeGitHubDirectory(
  number: number,
  github: GitHubReader,
): boolean {
  const files = github.files(number)
  const isListTruncated =
    files.length < github.pullRequest(number).changed_files
  return (
    isListTruncated ||
    files.some(({ filename, previous_filename }) =>
      [filename, previous_filename].some((path) =>
        path?.startsWith('.github/'),
      ),
    )
  )
}

function pullRequestsInMergeGroup(
  headSha: string,
  base: string,
  github: GitHubReader,
): number[] {
  const prefix = `refs/heads/gh-readonly-queue/${base}/pr-`
  const entries = new Map(
    github
      .queueRefs(base)
      .filter(({ ref }) => ref.startsWith(prefix))
      .map(({ ref, object }) => {
        const [number, parentSha] = ref.slice(prefix.length).split('-')
        return [object.sha, { number: Number(number), parentSha }]
      }),
  )
  const numbers: number[] = []
  let sha = headSha
  for (let entry = entries.get(sha); entry; entry = entries.get(sha)) {
    if (!Number.isInteger(entry.number) || !FULL_SHA.test(entry.parentSha)) {
      throw new Error(`Unexpected merge queue ref for ${sha}`)
    }
    numbers.push(entry.number)
    entries.delete(sha)
    sha = entry.parentSha
  }
  if (numbers.length === 0) {
    throw new Error(`No merge queue entry found for ${headSha}`)
  }
  if (!github.isMerged(sha, base)) {
    throw new Error(`Cannot trace the merge group back to ${base} from ${sha}`)
  }
  return numbers
}

export function describeVerdict(verdict: Verdict): string {
  if (verdict.kind === 'exempt') {
    return `PR ${verdict.number}: ${verdict.author} has write access or is known automation. No extra approval is needed.`
  }
  const { number, author, approvers } = verdict
  const names = approvers.length > 0 ? ` (${approvers.join(', ')})` : ''
  const count = `${approvers.length} of ${REQUIRED_APPROVALS} approvals on the latest commit${names}`
  if (isSatisfied(verdict)) return `PR ${number}: ${author} has ${count}.`
  return `PR ${number}: ${author} is an outside contributor and has ${count}. Different Comfy-Org reviewers must approve the latest commit before this can merge. A new commit needs new approvals.`
}

export function runGate(
  event: GateEvent,
  github: GitHubReader,
): { blocked: boolean; verdicts: Verdict[] } {
  if (event.kind === 'pull-request') {
    const verdict = evaluatePullRequest(event.number, github)
    const blocked =
      !isSatisfied(verdict) && mayChangeGitHubDirectory(event.number, github)
    return { blocked, verdicts: [verdict] }
  }
  const verdicts = pullRequestsInMergeGroup(
    event.headSha,
    event.base,
    github,
  ).map((number) => evaluatePullRequest(number, github))
  return { blocked: !verdicts.every(isSatisfied), verdicts }
}

function runGh(...args: string[]): string {
  return execFileSync('gh', ['api', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
}

export function createGitHubReader(
  repository: string,
  gh: (...args: string[]) => string = runGh,
): GitHubReader {
  function ghList<T>(path: string): T[] {
    const pages: T[][] = JSON.parse(gh('--paginate', '--slurp', path))
    return pages.flat()
  }
  const root = `repos/${repository}`
  return {
    pullRequest: (number) => JSON.parse(gh(`${root}/pulls/${number}`)),
    reviews: (number) => ghList(`${root}/pulls/${number}/reviews?per_page=100`),
    files: (number) => ghList(`${root}/pulls/${number}/files?per_page=100`),
    access: (login) =>
      JSON.parse(
        gh(`${root}/collaborators/${encodeURIComponent(login)}/permission`),
      ),
    queueRefs: (base) =>
      ghList(
        `${root}/git/matching-refs/heads/gh-readonly-queue/${base}/?per_page=100`,
      ),
    isMerged: (sha, base) => {
      const { status }: { status: string } = JSON.parse(
        gh(`${root}/compare/${sha}...${base}?per_page=1`),
      )
      return status === 'ahead' || status === 'identical'
    },
  }
}

export function parseGateEvent(payload: {
  pull_request?: { number: number }
  merge_group?: { head_sha: string; base_ref: string }
}): GateEvent {
  if (payload.merge_group) {
    return {
      kind: 'merge-group',
      headSha: payload.merge_group.head_sha,
      base: payload.merge_group.base_ref.replace(/^refs\/heads\//, ''),
    }
  }
  if (payload.pull_request) {
    return { kind: 'pull-request', number: payload.pull_request.number }
  }
  throw new Error('Expected a pull_request_target or merge_group event')
}

function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

function main(): void {
  const event = parseGateEvent(
    JSON.parse(readFileSync(requireEnv('GITHUB_EVENT_PATH'), 'utf8')),
  )
  const github = createGitHubReader(requireEnv('GITHUB_REPOSITORY'))
  const { blocked, verdicts } = runGate(event, github)
  for (const verdict of verdicts) {
    const level = isSatisfied(verdict)
      ? 'notice'
      : blocked
        ? 'error'
        : 'warning'
    process.stdout.write(`::${level}::${describeVerdict(verdict)}\n`)
  }
  const summary = verdicts.map(describeVerdict)
  if (blocked && event.kind === 'pull-request') {
    process.stdout.write(`::error::${GITHUB_DIRECTORY_NOTICE}\n`)
    summary.push(GITHUB_DIRECTORY_NOTICE)
  }
  appendFileSync(
    requireEnv('GITHUB_STEP_SUMMARY'),
    `${summary.map((line) => `- ${line}`).join('\n')}\n`,
  )
  if (blocked) process.exitCode = 1
}

const entry = process.argv.at(1)
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) main()
