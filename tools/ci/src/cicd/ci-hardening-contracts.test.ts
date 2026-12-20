import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'

interface WorkflowStep {
  id?: string
  name?: string
  if?: string
  run?: string
  uses?: string
  with?: Record<string, unknown>
  env?: Record<string, string>
}

interface Workflow {
  jobs: Record<string, { steps: WorkflowStep[] }>
}

function loadWorkflow(path: string): Workflow {
  return parse(readFileSync(path, 'utf8')) as Workflow
}

function runsRepositoryCode(step: WorkflowStep): boolean {
  return (
    step.uses?.startsWith('./') === true ||
    /\b(pnpm|npm|npx|node|tsx|bash)\b/.test(step.run ?? '')
  )
}

describe('PR_GH_TOKEN isolation from PR code', () => {
  it.for([
    '.github/workflows/ci-lint-format.yaml',
    '.github/workflows/i18n-update-core.yaml',
  ])(
    '%s exposes PR_GH_TOKEN only to jobs that run no repository code',
    (path) => {
      const jobs = Object.values(loadWorkflow(path).jobs)
      const tokenJobs = jobs.filter((job) =>
        JSON.stringify(job).includes('PR_GH_TOKEN'),
      )
      const untrustedJobs = jobs.filter((job) => !tokenJobs.includes(job))

      expect(tokenJobs).not.toHaveLength(0)
      expect(
        tokenJobs.flatMap((job) => job.steps).filter(runsRepositoryCode),
      ).toEqual([])
      expect(
        untrustedJobs
          .flatMap((job) => job.steps)
          .filter(
            (step) =>
              step.uses?.startsWith('actions/checkout@') &&
              step.with?.['persist-credentials'] !== false,
          ),
      ).toEqual([])
    },
  )
})

describe('release-version-bump stale PR closer', () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

  it('closes only nightly-bump PRs from comfy-pr-bot or github-actions[bot] on main', async () => {
    const workflow = loadWorkflow('.github/workflows/release-version-bump.yaml')
    const closeStep = workflow.jobs['bump-version'].steps.find(
      (step) => step.name === 'Close stale nightly version bump PRs',
    )
    const script = closeStep?.with?.script
    if (typeof script !== 'string') {
      throw new Error('Missing Close stale nightly version bump PRs script')
    }

    const pulls = [
      {
        number: 101,
        head: { ref: 'version-bump-main-20260401' },
        base: { ref: 'main' },
        user: { login: 'comfy-pr-bot' },
        labels: [{ name: 'Release' }, { name: 'nightly-bump' }],
      },
      {
        number: 102,
        head: { ref: 'version-bump-main-20260402' },
        base: { ref: 'main' },
        user: { login: 'github-actions[bot]' },
        labels: [{ name: 'nightly-bump' }],
      },
      {
        number: 103,
        head: { ref: 'version-bump-main-20260403' },
        base: { ref: 'main' },
        user: { login: 'comfy-pr-bot' },
        labels: [{ name: 'weekly-release-cut' }],
      },
      {
        number: 107,
        head: { ref: 'version-bump-main-1.63.1' },
        base: { ref: 'main' },
        user: { login: 'comfy-pr-bot' },
        labels: [{ name: 'Release' }],
      },
      {
        number: 108,
        head: { ref: 'version-bump-human-nightly' },
        base: { ref: 'main' },
        user: { login: 'human-dev' },
        labels: [{ name: 'nightly-bump' }],
      },
      {
        number: 104,
        head: { ref: 'version-bump-core-1-60' },
        base: { ref: 'core/1.60' },
        user: { login: 'comfy-pr-bot' },
        labels: [],
      },
      {
        number: 105,
        head: { ref: 'version-bump-human' },
        base: { ref: 'main' },
        user: { login: 'human-dev' },
        labels: [],
      },
      {
        number: 106,
        head: { ref: 'feat/unrelated' },
        base: { ref: 'main' },
        user: { login: 'comfy-pr-bot' },
        labels: [],
      },
    ]

    const closedPrs: number[] = []
    const deletedRefs: string[] = []
    const github = {
      rest: {
        pulls: {
          list: 'pulls.list',
          update: vi.fn(async ({ pull_number }: { pull_number: number }) => {
            closedPrs.push(pull_number)
          }),
        },
        git: {
          deleteRef: vi.fn(async ({ ref }: { ref: string }) => {
            deletedRefs.push(ref)
          }),
        },
      },
      paginate: vi.fn(async () => pulls),
    }
    const core = { info: vi.fn() }
    const context = { repo: { owner: 'Comfy-Org', repo: 'ComfyUI_frontend' } }

    const fn = new AsyncFunction('github', 'context', 'core', script)
    await fn(github, context, core)

    expect(closedPrs).toEqual([101, 102])
    expect(deletedRefs).toEqual([
      'heads/version-bump-main-20260401',
      'heads/version-bump-main-20260402',
    ])
    expect(core.info).toHaveBeenCalledWith('Closed 2 stale PR(s).')
  })
})
