import { describe, expect, it } from 'vitest'

import type {
  ChangedFile,
  GateEvent,
  GitHubReader,
  Review,
} from './outside-contributor-approvals'
import {
  createGitHubReader,
  describeVerdict,
  parseGateEvent,
  runGate,
} from './outside-contributor-approvals'

const HEAD = 'a'.repeat(40)
const OLD_HEAD = 'b'.repeat(40)
const MAIN = '0'.repeat(40)
const FIRST = '1'.repeat(40)
const SECOND = '2'.repeat(40)

const ROLES: Record<string, string> = {
  owner: 'admin',
  maintainer: 'maintain',
  member: 'write',
  'greenlight-bot': 'admin',
  'comfy-cursor-approver': 'write',
  triager: 'triage',
  outsider: 'read',
  bystander: 'read',
}

const LEGACY_PERMISSION: Record<string, string> = {
  maintain: 'write',
  triage: 'read',
}

const APPS = ['dependabot[bot]', 'coderabbitai[bot]', 'Copilot']

function account(login: string) {
  return { login, type: APPS.includes(login) ? 'Bot' : 'User' }
}

function review(login: string, state = 'APPROVED', commit_id = HEAD): Review {
  return { user: account(login), state, commit_id }
}

interface FakePullRequest {
  author: string | null
  reviews?: Review[]
  files?: ChangedFile[]
  changedFiles?: number
}

function fakeGitHub(
  pullRequests: Record<number, FakePullRequest>,
  queue: { number: number; sha: string; parent: string }[] = [
    { number: 1, sha: FIRST, parent: MAIN },
  ],
): GitHubReader {
  return {
    pullRequest: (number) => {
      const { author, files = [], changedFiles } = pullRequests[number]
      return {
        number,
        user: author === null ? null : account(author),
        head: { sha: HEAD },
        changed_files: changedFiles ?? files.length,
      }
    },
    reviews: (number) => pullRequests[number].reviews ?? [],
    files: (number) => pullRequests[number].files ?? [],
    access: (login) => {
      const role = ROLES[login]
      if (!role) throw new Error(`${login} is not a user`)
      return { permission: LEGACY_PERMISSION[role] ?? role, role_name: role }
    },
    queueRefs: (base) =>
      queue.map(({ number, sha, parent }) => ({
        ref: `refs/heads/gh-readonly-queue/${base}/pr-${number}-${parent}`,
        object: { sha },
      })),
    isMerged: (sha) => sha === MAIN,
  }
}

const inQueue = (headSha = FIRST): GateEvent => ({
  kind: 'merge-group',
  headSha,
  base: 'main',
})

function isBlocked(author: string | null, reviews: Review[] = []): boolean {
  return runGate(inQueue(), fakeGitHub({ 1: { author, reviews } })).blocked
}

describe('merge queue decision', () => {
  it.for(['owner', 'maintainer', 'member', 'dependabot[bot]'])(
    'lets %s merge without extra approvals',
    (author) => {
      expect(isBlocked(author)).toBe(false)
    },
  )

  it.for<[string, Review[]]>([
    ['no approval', []],
    ['one approval', [review('owner')]],
    ['the same person twice', [review('owner'), review('owner')]],
    [
      'an approval on an old commit',
      [review('owner'), review('member', 'APPROVED', OLD_HEAD)],
    ],
    ['a dismissed approval', [review('owner'), review('member', 'DISMISSED')]],
    [
      'an approval later replaced by a change request',
      [
        review('owner'),
        review('member'),
        review('member', 'CHANGES_REQUESTED'),
      ],
    ],
    ['a GitHub App approval', [review('owner'), review('coderabbitai[bot]')]],
    [
      'a machine account approval',
      [
        review('owner'),
        review('greenlight-bot'),
        review('comfy-cursor-approver'),
      ],
    ],
    [
      'approvals from people without write access',
      [review('owner'), review('bystander'), review('triager')],
    ],
    ['an approval from the author', [review('owner'), review('outsider')]],
    [
      'an approval from a deleted account',
      [review('owner'), { user: null, state: 'APPROVED', commit_id: HEAD }],
    ],
  ])('blocks an outside contributor with %s', ([, reviews]) => {
    expect(isBlocked('outsider', reviews)).toBe(true)
  })

  it.for<[string, Review[]]>([
    ['two different members', [review('owner'), review('member')]],
    [
      'a comment after an approval',
      [review('maintainer'), review('member'), review('member', 'COMMENTED')],
    ],
    [
      'a renewed approval on the latest commit',
      [
        review('owner'),
        review('member', 'APPROVED', OLD_HEAD),
        review('member'),
      ],
    ],
  ])('lets an outside contributor merge with %s', ([, reviews]) => {
    expect(isBlocked('outsider', reviews)).toBe(false)
  })

  it.for(['triager', 'Copilot', null])(
    'treats author %s as an outside contributor',
    (author) => {
      expect(isBlocked(author, [review('owner')])).toBe(true)
      expect(isBlocked(author, [review('owner'), review('member')])).toBe(false)
    },
  )

  it('fails when access cannot be read', () => {
    expect(() => isBlocked('renamed-account')).toThrow('is not a user')
  })
})

describe('merge groups with several pull requests', () => {
  const queue = [
    { number: 1, sha: FIRST, parent: MAIN },
    { number: 2, sha: SECOND, parent: FIRST },
  ]

  it('blocks a group when an earlier pull request lacks approvals', () => {
    const github = fakeGitHub(
      { 1: { author: 'outsider' }, 2: { author: 'member' } },
      queue,
    )
    expect(runGate(inQueue(SECOND), github).blocked).toBe(true)
  })

  it('ignores pull requests queued behind this group', () => {
    const github = fakeGitHub(
      { 1: { author: 'member' }, 2: { author: 'outsider' } },
      queue,
    )
    expect(runGate(inQueue(FIRST), github).blocked).toBe(false)
  })

  it('fails for a commit that is already on the base branch', () => {
    expect(() => runGate(inQueue(MAIN), fakeGitHub({}, queue))).toThrow(
      'No merge queue entry',
    )
  })

  it.for<[string, typeof queue]>([
    ['the group has no queue entry', []],
    ['an earlier entry is missing', [queue[1]]],
    ['a queue ref is malformed', [{ number: 2, sha: SECOND, parent: 'main' }]],
  ])('fails when %s', ([, entries]) => {
    const github = fakeGitHub({ 2: { author: 'member' } }, entries)
    expect(() => runGate(inQueue(SECOND), github)).toThrow()
  })
})

describe('pull request preview', () => {
  it('tells an outside contributor what is missing without blocking', () => {
    const github = fakeGitHub({
      1: { author: 'outsider', reviews: [review('owner')] },
    })
    const { blocked, verdicts } = runGate(
      { kind: 'pull-request', number: 1 },
      github,
    )
    expect(blocked).toBe(false)
    expect(verdicts.map(describeVerdict).join()).toContain(
      '1 of 2 approvals on the latest commit (owner)',
    )
  })
})

describe('pull requests that change .github/', () => {
  const workflow = { filename: '.github/workflows/ci.yaml' }
  const source = { filename: 'src/main.ts' }

  function isPullRequestBlocked(pullRequest: FakePullRequest): boolean {
    return runGate(
      { kind: 'pull-request', number: 1 },
      fakeGitHub({ 1: pullRequest }),
    ).blocked
  }

  it.for<[string, Partial<FakePullRequest>]>([
    ['changes a file in .github/', { files: [source, workflow] }],
    [
      'moves a file out of .github/',
      {
        files: [
          { filename: 'docs/ci.yaml', previous_filename: workflow.filename },
        ],
      },
    ],
    [
      'has more files than GitHub lists',
      {
        files: [source],
        changedFiles: 2,
      },
    ],
    [
      'has only one approval',
      {
        files: [workflow],
        reviews: [review('owner')],
      },
    ],
    [
      'has a new commit after its approvals',
      {
        files: [workflow],
        reviews: [
          review('owner', 'APPROVED', OLD_HEAD),
          review('member', 'APPROVED', OLD_HEAD),
        ],
      },
    ],
  ])('blocks an outside pull request that %s', ([, pullRequest]) => {
    expect(isPullRequestBlocked({ author: 'outsider', ...pullRequest })).toBe(
      true,
    )
  })

  it.for<[string, FakePullRequest]>([
    [
      'an outside pull request with two approvals on the latest commit',
      {
        author: 'outsider',
        files: [workflow],
        reviews: [review('owner'), review('member')],
      },
    ],
    ['a member pull request', { author: 'member', files: [workflow] }],
    [
      'an outside pull request that only has similar paths',
      {
        author: 'outsider',
        files: [{ filename: 'docs/.github/a.md' }, { filename: '.githubber' }],
      },
    ],
  ])('does not block %s', ([, pullRequest]) => {
    expect(isPullRequestBlocked(pullRequest)).toBe(false)
  })

  it('reads every page of changed files', () => {
    const pages = [Array.from({ length: 100 }, () => source), [workflow]]
    const github = createGitHubReader('owner/repo', (...args) =>
      JSON.stringify(args.includes('--paginate') ? pages : pages[0]),
    )
    expect(github.files(1)).toHaveLength(101)
    expect(github.files(1)).toContainEqual(workflow)
  })
})

describe('parseGateEvent', () => {
  it('reads each supported payload', () => {
    expect(
      parseGateEvent({
        merge_group: { head_sha: HEAD, base_ref: 'refs/heads/main' },
      }),
    ).toEqual({ kind: 'merge-group', headSha: HEAD, base: 'main' })
    expect(parseGateEvent({ pull_request: { number: 7 } })).toEqual({
      kind: 'pull-request',
      number: 7,
    })
  })

  it('rejects any other payload', () => {
    expect(() => parseGateEvent({})).toThrow('merge_group')
  })
})
