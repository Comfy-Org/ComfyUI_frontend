import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

function getAllSteps(workflow: Workflow): Array<{
  jobId: string
  step: WorkflowStep
}> {
  return Object.entries(workflow.jobs).flatMap(([jobId, job]) =>
    job.steps.map((step) => ({ jobId, step }))
  )
}

function serializeStepValues(step: WorkflowStep): string {
  return JSON.stringify({ uses: step.uses, with: step.with, env: step.env })
}

describe('P0.3 PR_GH_TOKEN isolation during unreviewed PR code execution', () => {
  const workflowSpecs = [
    {
      path: '.github/workflows/ci-lint-format.yaml',
      jobId: 'lint',
      pushStepName: 'Push changes',
      allowedPushTokenExprs: [
        '${{ secrets.PR_GH_TOKEN || github.token }}',
        '${{ secrets.PR_GH_TOKEN }}'
      ]
    },
    {
      path: '.github/workflows/i18n-update-core.yaml',
      jobId: 'update-locales',
      pushStepName: 'Push updated locales',
      allowedPushTokenExprs: ['${{ secrets.PR_GH_TOKEN }}']
    }
  ] as const

  it.for([...workflowSpecs])(
    '$path disables persisted checkout credentials and restricts PR_GH_TOKEN to the isolated git push step',
    ({ path, jobId, pushStepName, allowedPushTokenExprs }) => {
      const workflow = loadWorkflow(path)
      const allSteps = getAllSteps(workflow)

      const checkoutSteps = allSteps.filter(({ step }) =>
        step.uses?.startsWith('actions/checkout@')
      )
      expect(checkoutSteps.length).toBeGreaterThan(0)
      for (const { step } of checkoutSteps) {
        expect(step.with?.['persist-credentials']).toBe(false)
        expect(serializeStepValues(step)).not.toContain('PR_GH_TOKEN')
      }

      const tokenConsumers = allSteps.filter(({ step }) =>
        serializeStepValues(step).includes('PR_GH_TOKEN')
      )
      expect(tokenConsumers).toHaveLength(1)
      expect(tokenConsumers[0].jobId).toBe(jobId)
      expect(tokenConsumers[0].step.name).toBe(pushStepName)

      const pushStep = tokenConsumers[0].step
      expect(allowedPushTokenExprs).toContain(pushStep.env?.PUSH_TOKEN)
      expect(pushStep.uses).toBeUndefined()
      expect(pushStep.run).toContain('GIT_ASKPASS=')
      expect(pushStep.run).toContain('GIT_TERMINAL_PROMPT=0')
      expect(pushStep.run).toContain('GIT_CONFIG_GLOBAL=/dev/null')
      expect(pushStep.run).toContain('GIT_CONFIG_NOSYSTEM=1')
      expect(pushStep.run).toContain('-c core.hooksPath=/dev/null')
      expect(pushStep.run).toContain('-c credential.helper=')
      expect(pushStep.run).toContain('-c core.askPass=')
      expect(pushStep.run).toContain(
        '"https://github.com/${GITHUB_REPOSITORY}.git"'
      )
      expect(pushStep.run).not.toMatch(/\b(pnpm|npm|npx|node)\b/)
    }
  )

  function extractGitConfigGuardPattern(
    workflowPath: string,
    jobId: string,
    stepName: string
  ): string {
    const pushStep = loadWorkflow(workflowPath).jobs[jobId].steps.find(
      (step) => step.name === stepName
    )
    const guardLine = pushStep?.run
      ?.split('\n')
      .find((line) =>
        line.includes('git config --local --includes --get-regexp')
      )
    const regexMatch = guardLine?.match(/'([^']+)'/)
    if (!regexMatch) {
      throw new Error(`Missing --includes git config guard in ${workflowPath}`)
    }
    return regexMatch[1]
  }

  it('rejects poisoned local and included git config keys while allowing Husky core.hooksPath', () => {
    const lintPattern = extractGitConfigGuardPattern(
      '.github/workflows/ci-lint-format.yaml',
      'lint',
      'Push changes'
    )
    const i18nPattern = extractGitConfigGuardPattern(
      '.github/workflows/i18n-update-core.yaml',
      'update-locales',
      'Push updated locales'
    )
    expect(lintPattern).toBe(i18nPattern)

    const repoDir = mkdtempSync(join(tmpdir(), 'git-config-guard-'))
    const git = (args: string[]) =>
      execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' })
    const runGuard = () =>
      git(['config', '--local', '--includes', '--get-regexp', lintPattern])

    try {
      git(['init', '-q'])
      git(['config', '--local', 'core.hooksPath', '.husky/_'])
      expect(runGuard).toThrow()

      for (const [key, val] of [
        ['core.askPass', '/tmp/evil-askpass'],
        ['core.fsmonitor', 'true'],
        ['core.sshCommand', 'evil-ssh'],
        ['http.https://github.com/.extraheader', 'AUTHORIZATION: basic foo'],
        ['url.https://evil.example/.insteadOf', 'https://github.com/'],
        ['credential.helper', '!/tmp/evil']
      ]) {
        git(['config', '--local', key, val])
        expect(runGuard().toLowerCase()).toContain(key.toLowerCase())
        git(['config', '--local', '--unset-all', key])
      }

      const includedConfig = join(repoDir, 'evil.gitconfig')
      writeFileSync(
        includedConfig,
        '[url "https://evil.example/"]\n\tinsteadOf = https://github.com/\n'
      )
      git(['config', '--local', 'include.path', includedConfig])
      const includedMatch = runGuard().toLowerCase()
      expect(includedMatch).toContain('include.path')
      expect(includedMatch).toContain('url.https://evil.example/.insteadof')
    } finally {
      rmSync(repoDir, { recursive: true, force: true })
    }
  })
})

describe('P0.4 ci-dist-inspection runs scans on all triggers and covers desktop + prod builds', () => {
  function loadDistInspectionParallelSteps(): {
    on: Record<string, unknown>
    steps: WorkflowStep[]
  } {
    const workflow = parse(
      readFileSync('.github/workflows/ci-dist-inspection.yaml', 'utf8')
    ) as {
      on: Record<string, unknown>
      jobs: {
        inspect: {
          steps: Array<WorkflowStep & { parallel?: WorkflowStep[] }>
        }
      }
    }
    const parallelBlock = workflow.jobs.inspect.steps.find((step) =>
      Array.isArray(step.parallel)
    )
    if (!parallelBlock?.parallel) throw new Error('Missing parallel scan step')
    return { on: workflow.on, steps: parallelBlock.parallel }
  }

  it('runs every telemetry and Turnstile check unconditionally and covers localhost + desktop prod', () => {
    const { on, steps } = loadDistInspectionParallelSteps()
    expect(on).toHaveProperty('pull_request')
    expect(on).toHaveProperty('push')
    expect(on).toHaveProperty('workflow_dispatch')

    const scanSteps = steps.filter(
      (step) =>
        typeof step.run === 'string' &&
        step.run.includes('scan-dist-telemetry.ts')
    )
    expect(scanSteps.length).toBeGreaterThanOrEqual(8)
    expect(scanSteps.every((step) => step.if === undefined)).toBe(true)

    const prodDesktopStep = steps.find(
      (step) => step.name === 'Inspect minified production and desktop builds'
    )
    expect(prodDesktopStep).toBeDefined()
    expect(prodDesktopStep!.if).toBeUndefined()
    const prodRun = prodDesktopStep!.run ?? ''
    expect(prodRun).toContain('for dist_target in localhost desktop')
    expect(prodRun).toContain('ENABLE_MINIFY=true')
    expect(prodRun).toContain('USE_PROD_CONFIG=true')
    expect(prodRun).toContain('--outDir "$out_dir"')
    expect(prodRun).not.toContain(' -- --outDir')
  })
})

describe('P0.5 release-version-bump stale PR closer author filter', () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

  it('closes stale version-bump-* PRs authored by comfy-pr-bot or github-actions[bot] without closing human or weekly-cut PRs', async () => {
    const workflow = loadWorkflow('.github/workflows/release-version-bump.yaml')
    const closeStep = workflow.jobs['bump-version'].steps.find(
      (step) => step.name === 'Close stale nightly version bump PRs'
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
        labels: []
      },
      {
        number: 102,
        head: { ref: 'version-bump-main-20260402' },
        base: { ref: 'main' },
        user: { login: 'github-actions[bot]' },
        labels: []
      },
      {
        number: 103,
        head: { ref: 'version-bump-main-20260403' },
        base: { ref: 'main' },
        user: { login: 'comfy-pr-bot' },
        labels: [{ name: 'weekly-release-cut' }]
      },
      {
        number: 104,
        head: { ref: 'version-bump-core-1-60' },
        base: { ref: 'core/1.60' },
        user: { login: 'comfy-pr-bot' },
        labels: []
      },
      {
        number: 105,
        head: { ref: 'version-bump-human' },
        base: { ref: 'main' },
        user: { login: 'human-dev' },
        labels: []
      },
      {
        number: 106,
        head: { ref: 'feat/unrelated' },
        base: { ref: 'main' },
        user: { login: 'comfy-pr-bot' },
        labels: []
      }
    ]

    const closedPrs: number[] = []
    const deletedRefs: string[] = []
    const github = {
      rest: {
        pulls: {
          list: 'pulls.list',
          update: vi.fn(async ({ pull_number }: { pull_number: number }) => {
            closedPrs.push(pull_number)
          })
        },
        git: {
          deleteRef: vi.fn(async ({ ref }: { ref: string }) => {
            deletedRefs.push(ref)
          })
        }
      },
      paginate: vi.fn(async () => pulls)
    }
    const core = { info: vi.fn() }
    const context = { repo: { owner: 'Comfy-Org', repo: 'ComfyUI_frontend' } }

    const fn = new AsyncFunction('github', 'context', 'core', script)
    await fn(github, context, core)

    expect(closedPrs).toEqual([101, 102])
    expect(deletedRefs).toEqual([
      'heads/version-bump-main-20260401',
      'heads/version-bump-main-20260402'
    ])
    expect(core.info).toHaveBeenCalledWith('Closed 2 stale PR(s).')
  })
})
