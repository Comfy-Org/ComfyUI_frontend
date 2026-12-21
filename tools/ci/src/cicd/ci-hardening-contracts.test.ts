import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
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

const SHELL_CONTROL = /[;&|`<>]|\$\(/

function withoutQuotedText(command: string): string {
  return command
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\$`]|\\.|\$(?!\())*"/g, '""')
    .replace(/\s\d?>&\d$/, '')
}

function runsUnlistedCode(step: WorkflowStep): boolean {
  if (step.uses !== undefined) return !CREDENTIALED_ACTION.test(step.uses)
  if (step.run === undefined) return true
  return shellCommands(step.run).some(
    (command) =>
      SHELL_CONTROL.test(withoutQuotedText(command)) ||
      !CREDENTIALED_COMMANDS.has(command.split(/\s+/)[0]),
  )
}

const PUSH_JOBS = [
  {
    path: '.github/workflows/ci-lint-format.yaml',
    job: 'push-autofix',
    patch: 'autofix.patch',
    allowedFile: 'src/app.ts',
    blockedFile: '.github/workflows/ci.yaml',
    sha: '${{ github.event.pull_request.head.sha }}',
    branch: '${{ github.head_ref }}',
  },
  {
    path: '.github/workflows/i18n-update-core.yaml',
    job: 'push-locales',
    patch: 'locales.patch',
    allowedFile: 'src/locales/en.json',
    blockedFile: 'src/app.ts',
    sha: '${{ github.event.pull_request.head.sha || github.sha }}',
    branch: '${{ github.head_ref || github.ref_name }}',
  },
] as const

type PushJob = (typeof PUSH_JOBS)[number]
type RemoteChange = 'none' | 'moved' | 'deleted'

function pushJobSteps({ path, job }: PushJob) {
  const { steps } = loadWorkflow(path).jobs[job]
  const checkout = steps.find((step) =>
    step.uses?.startsWith('actions/checkout@'),
  )
  const push = steps.find((step) => step.run?.includes('git push'))
  assert.isDefined(checkout)
  assert.isDefined(push)
  return { checkout, push }
}

const ISOLATED_GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...ISOLATED_GIT_ENV },
    },
  ).trim()
}

function writeFiles(root: string, files: Record<string, string>): void {
  Object.entries(files).forEach(([file, contents]) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), contents)
  })
}

function runPushStep(
  pushJob: PushJob,
  patchedFile: string,
  remoteChange: RemoteChange,
) {
  const root = mkdtempSync(join(tmpdir(), 'push-step-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const [remote, seed, work, temp] = ['remote.git', 'seed', 'work', 'temp'].map(
    (name) => join(root, name),
  )
  mkdirSync(seed)
  mkdirSync(temp)
  git(root, 'init', '-q', '--bare', remote)
  git(seed, 'init', '-q')
  writeFiles(seed, {
    'src/app.ts': 'export {}\n',
    'src/locales/en.json': '{}\n',
    '.github/workflows/ci.yaml': 'on: push\n',
  })
  git(seed, 'add', '-A')
  git(seed, 'commit', '-qm', 'base')
  git(seed, 'push', '-q', remote, 'HEAD:refs/heads/feature')
  const base = git(seed, 'rev-parse', 'HEAD')

  writeFiles(seed, { [patchedFile]: 'changed\n' })
  git(seed, 'add', '-A')
  writeFileSync(
    join(temp, pushJob.patch),
    git(seed, 'diff', '--cached', '--binary') + '\n',
  )
  git(seed, 'reset', '-q', '--hard')
  git(root, 'clone', '-q', remote, work)
  git(work, 'checkout', '-q', '--detach', base)

  const remoteMoves: Record<RemoteChange, () => void> = {
    none: () => {},
    moved: () => {
      git(seed, 'commit', '-q', '--allow-empty', '-m', 'moved')
      git(seed, 'push', '-q', remote, 'HEAD:refs/heads/feature')
    },
    deleted: () => git(seed, 'push', '-q', remote, ':refs/heads/feature'),
  }
  remoteMoves[remoteChange]()
  const moved = git(seed, 'rev-parse', 'HEAD')

  const result = spawnSync('bash', ['-c', pushJobSteps(pushJob).push.run!], {
    cwd: work,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: root,
      ...ISOLATED_GIT_ENV,
      RUNNER_TEMP: temp,
      TARGET_BRANCH: 'feature',
      BASE_SHA: base,
    },
  })

  const head = git(
    remote,
    'for-each-ref',
    '--format=%(objectname)',
    'refs/heads/feature',
  )
  const parent = head === '' ? '' : git(remote, 'rev-parse', `${head}^@`)
  const states: Record<string, string> = {
    '': 'absent',
    [base]: 'base',
    [moved]: moved === base ? 'base' : 'moved',
  }
  return {
    pushed: result.status === 0,
    remote: states[head] ?? (parent === base ? 'patched' : 'unexpected'),
  }
}

const PUSH_SCENARIOS = PUSH_JOBS.flatMap((pushJob) => [
  {
    pushJob,
    label: 'pushes a patch inside its paths',
    file: pushJob.allowedFile,
    remoteChange: 'none' as const,
    expected: { pushed: true, remote: 'patched' },
  },
  {
    pushJob,
    label: `refuses a patch touching ${pushJob.blockedFile}`,
    file: pushJob.blockedFile,
    remoteChange: 'none' as const,
    expected: { pushed: false, remote: 'base' },
  },
  {
    pushJob,
    label: 'refuses to overwrite a branch that moved',
    file: pushJob.allowedFile,
    remoteChange: 'moved' as const,
    expected: { pushed: false, remote: 'moved' },
  },
  {
    pushJob,
    label: 'refuses to recreate a deleted branch',
    file: pushJob.allowedFile,
    remoteChange: 'deleted' as const,
    expected: { pushed: false, remote: 'absent' },
  },
])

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
  it.for([
    'git status && pnpm lint:fix',
    'git status; pnpm lint:fix',
    'git status || pnpm lint:fix',
    'git diff | sh',
    'git log $(pnpm lint:fix)',
    'echo "$(pnpm lint:fix)"',
    'git log `pnpm lint:fix`',
    'git apply < /dev/stdin',
    'pnpm lint:fix',
  ])('treats `%s` as running unlisted code', (run) => {
    expect(runsUnlistedCode({ run })).toBe(true)
  })

  it('treats a step it cannot read, such as a parallel block, as running unlisted code', () => {
    expect(
      runsUnlistedCode(
        workflowStepSchema.parse({ parallel: [{ run: 'pnpm lint:fix' }] }),
      ),
    ).toBe(true)
  })

  it('generates locales on the commit the push job leases', () => {
    const checkout = loadWorkflow(
      '.github/workflows/i18n-update-core.yaml',
    ).jobs['update-locales'].steps.find((step) =>
      step.uses?.startsWith('actions/checkout@'),
    )
    expect(checkout?.with?.ref).toBe(
      '${{ github.event.pull_request.head.sha || github.sha }}',
    )
  })

  it.for(PUSH_JOBS)(
    '$job checks out and leases the event SHA on the PR branch',
    (pushJob) => {
      const { checkout, push } = pushJobSteps(pushJob)
      expect(checkout.with?.ref).toBe(pushJob.sha)
      expect(push.env).toMatchObject({
        BASE_SHA: pushJob.sha,
        TARGET_BRANCH: pushJob.branch,
      })
    },
  )

  it.for(PUSH_SCENARIOS)(
    '$pushJob.job $label',
    ({ pushJob, file, remoteChange, expected }) => {
      expect(runPushStep(pushJob, file, remoteChange)).toEqual(expected)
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
        labels: [{ name: 'nightly-bump' }],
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
        labels: [{ name: 'nightly-bump' }],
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

  it('opens the bump PR with the prepared labels, branch and base', () => {
    const createPr = loadWorkflow(
      '.github/workflows/release-version-bump.yaml',
    ).jobs['bump-version'].steps.find((step) =>
      step.uses?.startsWith('peter-evans/create-pull-request@'),
    )
    expect(createPr?.with).toMatchObject({
      labels: '${{ steps.prepared-inputs.outputs.labels }}',
      base: '${{ steps.prepared-inputs.outputs.branch }}',
      branch: expect.stringMatching(
        /^version-bump-\$\{\{ steps\.prepared-inputs\.outputs\.branch_slug \}\}-/,
      ),
    })
  })
})
