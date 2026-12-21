import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assert, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

const workflowStepSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  if: z.string().optional(),
  run: z.string().optional(),
  uses: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
  env: z.record(z.string(), z.unknown()).optional(),
})

type WorkflowStep = z.infer<typeof workflowStepSchema>

const workflowSchema = z.object({
  env: z.record(z.string(), z.unknown()).optional(),
  jobs: z.record(
    z.string(),
    z.looseObject({ steps: z.array(workflowStepSchema).default([]) }),
  ),
})

function loadWorkflow(path: string) {
  return workflowSchema.parse(parse(readFileSync(path, 'utf8')))
}

const CREDENTIALED_ACTION =
  /^actions\/(checkout|download-artifact|github-script)@[0-9a-f]{40}$/
const CREDENTIALED_COMMANDS = new Set(['set', 'git', 'echo', 'exit', 'fi'])

function shellCommands(run: string): string[] {
  return run
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^if\s+(!\s+)?/, '')
        .replace(/;\s*then$/, ''),
    )
    .filter((line) => line !== '')
}

function runsUnlistedCode(step: WorkflowStep): boolean {
  if (step.uses !== undefined) return !CREDENTIALED_ACTION.test(step.uses)
  return shellCommands(step.run ?? '').some(
    (command) => !CREDENTIALED_COMMANDS.has(command.split(/\s+/)[0]),
  )
}

describe('PR_GH_TOKEN isolation from PR code', () => {
  it.for([
    '.github/workflows/ci-lint-format.yaml',
    '.github/workflows/i18n-update-core.yaml',
  ])(
    '%s exposes PR_GH_TOKEN only to jobs that run allowlisted steps on the event SHA',
    (path) => {
      const workflow = loadWorkflow(path)
      const jobs = Object.values(workflow.jobs)
      const tokenJobs = jobs.filter((job) =>
        JSON.stringify(job).includes('PR_GH_TOKEN'),
      )
      const untrustedJobs = jobs.filter((job) => !tokenJobs.includes(job))

      expect(JSON.stringify(workflow.env ?? {})).not.toContain('PR_GH_TOKEN')
      expect(tokenJobs).not.toHaveLength(0)
      const tokenSteps = tokenJobs.flatMap((job) => job.steps)
      expect(tokenSteps.filter(runsUnlistedCode)).toEqual([])
      expect(JSON.stringify(tokenSteps)).not.toMatch(
        /needs\.[\w-]+\.outputs\.[\w-]*base/,
      )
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
    assert.isString(script)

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

describe('release-version-bump input preparation', () => {
  function prepareInputs(env: Record<string, string | undefined>) {
    const workflow = loadWorkflow('.github/workflows/release-version-bump.yaml')
    const run =
      workflow.jobs['bump-version'].steps.find(
        ({ id }) => id === 'prepared-inputs',
      )?.run ?? ''
    expect(run).not.toBe('')
    const dir = mkdtempSync(join(tmpdir(), 'prepare-inputs-'))
    const outputFile = join(dir, 'output')
    try {
      execFileSync('bash', ['-c', run], {
        env: {
          PATH: process.env.PATH,
          RAW_VERSION_TYPE: '',
          RAW_PRE_RELEASE: '',
          RAW_BRANCH: '',
          SCHEDULE: '',
          GITHUB_OUTPUT: outputFile,
          ...env,
        },
      })
      return Object.fromEntries(
        readFileSync(outputFile, 'utf8')
          .trim()
          .split('\n')
          .map((line): [string, string] => {
            const separator = line.indexOf('=')
            return [line.slice(0, separator), line.slice(separator + 1)]
          }),
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it.for([
    {
      label: 'the nightly schedule',
      env: { EVENT_NAME: 'schedule', SCHEDULE: '0 0 * * *' },
      expected: {
        version_type: 'patch',
        branch_slug: 'main-nightly',
        labels: 'Release,nightly-bump',
      },
    },
    {
      label: 'the weekly schedule',
      env: { EVENT_NAME: 'schedule', SCHEDULE: '0 20 * * 1' },
      expected: {
        version_type: 'minor',
        branch_slug: 'main',
        labels: 'Release,weekly-release-cut',
      },
    },
    {
      label: 'a manual patch bump on main',
      env: {
        EVENT_NAME: 'workflow_dispatch',
        RAW_VERSION_TYPE: 'patch',
        RAW_BRANCH: 'main',
      },
      expected: {
        version_type: 'patch',
        branch_slug: 'main',
        labels: 'Release',
      },
    },
    {
      label: 'a manual patch bump on a core branch',
      env: {
        EVENT_NAME: 'workflow_dispatch',
        RAW_VERSION_TYPE: 'patch',
        RAW_BRANCH: 'core/1.62',
      },
      expected: {
        version_type: 'patch',
        branch_slug: 'core-1-62',
        labels: 'Release',
      },
    },
  ])('labels only $label as nightly', ({ env, expected }) => {
    expect(prepareInputs(env)).toMatchObject(expected)
  })
})
