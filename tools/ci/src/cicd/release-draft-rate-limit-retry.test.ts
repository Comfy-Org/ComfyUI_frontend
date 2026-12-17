import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

interface WorkflowStep {
  id?: string
  name?: string
  if?: string
  run?: string
  uses?: string
  with?: Record<string, unknown>
  'continue-on-error'?: boolean
  env?: Record<string, string>
}

interface WorkflowJob {
  if?: string
  needs?: string | string[]
  outputs?: Record<string, string>
  steps: WorkflowStep[]
}

interface Workflow {
  env?: Record<string, string>
  jobs: Record<string, WorkflowJob>
}

const workflow = parse(
  readFileSync('.github/workflows/release-draft-create.yaml', 'utf8')
) as Workflow
const { steps } = workflow.jobs.draft_release
const buildSteps = workflow.jobs.build.steps

const stepNamed = (name: string, jobSteps: WorkflowStep[] = steps) => {
  const step = jobSteps.find((s) => s.name === name)
  if (!step) throw new Error(`No step named ${name}`)
  return step
}

const recoverWorkflow = parse(
  readFileSync('.github/workflows/release-recover-tag.yaml', 'utf8')
) as {
  on: {
    workflow_dispatch: {
      inputs: Record<
        string,
        { default?: string; type?: string; options?: string[] }
      >
    }
  }
  jobs: { recover: { steps: WorkflowStep[] } }
}

const releaseToken = stepNamed('Create release token')
const firstAttempt = stepNamed('Create release')
const waitStep = stepNamed('Wait for release token rate limit reset')
const refreshToken = stepNamed('Refresh release token')
const retry = stepNamed('Retry create release')

const writeStub = (dir: string, name: string, body: string) => {
  const path = join(dir, name)
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(path, 0o755)
}

const coreQuotaFilter = String.raw`.resources.core | "\(.remaining) \(.reset)"`

const runWaitStep = (remaining: number, secondsUntilReset: number) => {
  const binDir = mkdtempSync(join(tmpdir(), 'release-wait-'))
  try {
    const sleepLog = join(binDir, 'sleep.log')
    const now = 1_000_000
    writeStub(binDir, 'date', `echo ${now}`)
    writeStub(binDir, 'sleep', `echo "$1" >> '${sleepLog}'`)
    writeStub(
      binDir,
      'gh',
      `[[ "$1 $2 $3" == "api rate_limit --jq" && "$4" == '${coreQuotaFilter}' ]] || exit 1\necho ${remaining} ${now + secondsUntilReset}`
    )
    execFileSync('bash', ['-e', '-c', waitStep.run ?? ''], {
      env: { ...process.env, PATH: `${binDir}${delimiter}${process.env.PATH}` }
    })
    try {
      return readFileSync(sleepLog, 'utf8').trim()
    } catch {
      return null
    }
  } finally {
    rmSync(binDir, { recursive: true, force: true })
  }
}

describe('draft_release rate limit recovery', () => {
  it('survives a failed first attempt so the retry can run', () => {
    expect(firstAttempt['continue-on-error']).toBe(true)
    expect(firstAttempt.id).toBe('create_release')
    expect(waitStep.if).toBe("steps.create_release.outcome == 'failure'")
    expect(retry.if).toBe("steps.create_release.outcome == 'failure'")
  })

  it('checks the quota of the token the release steps use', () => {
    expect(waitStep.env?.GH_TOKEN).toBe(firstAttempt.with?.token)
  })

  it('mints a fresh App token after the wait for the retry to use', () => {
    const order = [waitStep, refreshToken, retry].map((s) => steps.indexOf(s))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(refreshToken.uses).toBe(releaseToken.uses)
    expect(refreshToken.with).toEqual(releaseToken.with)
    expect(refreshToken.if).toContain(
      "steps.create_release.outcome == 'failure'"
    )
    expect(refreshToken.if).toContain("vars.RELEASE_APP_CLIENT_ID != ''")
    expect(retry.with?.token).toMatch(
      /^\$\{\{ steps\.retry_token\.outputs\.token \|\| steps\.release_token\.outputs\.token \|\| /
    )
  })

  it('fails the job when the retry fails', () => {
    expect(retry['continue-on-error']).toBeUndefined()
  })

  it('retries with the same action and inputs', () => {
    expect(retry.uses).toBe(firstAttempt.uses)
    expect(retry.with).toEqual(firstAttempt.with)
    expect(retry.with?.tag_name).toBe('v${{ needs.build.outputs.version }}')
  })

  it.for([
    { remaining: 0, secondsUntilReset: 600, slept: '605' },
    { remaining: 99, secondsUntilReset: 60, slept: '65' },
    { remaining: 100, secondsUntilReset: 600, slept: null },
    { remaining: 0, secondsUntilReset: -60, slept: null }
  ])(
    'with $remaining calls left and reset in $secondsUntilReset s, sleeps $slept',
    ({ remaining, secondsUntilReset, slept }) => {
      expect(runWaitStep(remaining, secondsUntilReset)).toBe(slept)
    }
  )
})

function runVersionChangeGuard(
  prevPackageJson: Record<string, unknown>,
  nextPackageJson: Record<string, unknown>,
  extraFileContent?: string
): string {
  const repoDir = mkdtempSync(join(tmpdir(), 'release-version-guard-'))
  const outputFile = join(repoDir, 'github_output.txt')
  try {
    const git = (args: string[]) =>
      execFileSync('git', args, {
        cwd: repoDir,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com'
        }
      })

    git(['init', '-q'])
    writeFileSync(
      join(repoDir, 'package.json'),
      JSON.stringify(prevPackageJson, null, 2)
    )
    writeFileSync(join(repoDir, 'README.md'), 'initial\n')
    git(['add', 'package.json', 'README.md'])
    git(['commit', '-q', '-m', 'base'])

    writeFileSync(
      join(repoDir, 'package.json'),
      JSON.stringify(nextPackageJson, null, 2)
    )
    if (extraFileContent !== undefined) {
      writeFileSync(join(repoDir, 'README.md'), extraFileContent)
    }
    git(['add', 'package.json', 'README.md'])
    git(['commit', '-q', '-m', 'head'])

    const guardStep = stepNamed('Check if package version changed', buildSteps)
    writeFileSync(outputFile, '')
    execFileSync('bash', ['-c', guardStep.run ?? ''], {
      cwd: repoDir,
      env: { ...process.env, GITHUB_OUTPUT: outputFile }
    })
    return readFileSync(outputFile, 'utf8').trim()
  } finally {
    rmSync(repoDir, { recursive: true, force: true })
  }
}

describe('release-draft-create merge_commit_sha provenance & version guard', () => {
  const mergeShaExpr = '${{ github.event.pull_request.merge_commit_sha }}'

  it('pins build checkout, release target_commitish, publish_types ref, and summary checkout to merge_commit_sha', () => {
    const buildCheckout = stepNamed('Checkout merge commit', buildSteps)
    expect(buildCheckout.uses).toMatch(/^actions\/checkout@/)
    expect(buildCheckout.with?.ref).toBe(mergeShaExpr)
    expect(buildCheckout.with?.['fetch-depth']).toBe(2)
    expect(buildCheckout.with?.['persist-credentials']).toBe(false)

    expect(firstAttempt.with?.target_commitish).toBe(mergeShaExpr)
    expect(retry.with?.target_commitish).toBe(mergeShaExpr)

    const publishStep = stepNamed(
      'Dispatch the trusted types publish workflow',
      workflow.jobs.publish_types.steps
    )
    expect(publishStep.env?.MERGE_SHA).toBe(mergeShaExpr)
    expect(publishStep.run).toContain('-f "inputs[ref]=$MERGE_SHA"')

    const summaryCheckout = stepNamed(
      'Checkout merge commit',
      workflow.jobs.comment_release_summary.steps
    )
    expect(summaryCheckout.with?.ref).toBe(mergeShaExpr)
    expect(summaryCheckout.with?.['fetch-depth']).toBe(2)
  })

  it('gates build steps and all downstream jobs on package.json .version changing', () => {
    expect(workflow.jobs.build.outputs?.should_release).toBe(
      '${{ steps.version_change.outputs.changed }}'
    )

    for (const name of [
      'Get current version',
      'Check if prerelease',
      'Build project',
      'Upload dist artifact'
    ]) {
      expect(stepNamed(name, buildSteps).if).toBe(
        "steps.version_change.outputs.changed == 'true'"
      )
    }

    for (const jobName of [
      'draft_release',
      'publish_types',
      'enforce_latest'
    ]) {
      expect(workflow.jobs[jobName].if).toBe(
        "needs.build.outputs.should_release == 'true'"
      )
    }
    expect(workflow.jobs.comment_release_summary.if).toBe(
      "success() && needs.build.outputs.should_release == 'true'"
    )
  })

  it.for([
    {
      label: 'package.json is untouched',
      prev: { name: 'pkg', version: '1.62.1' },
      next: { name: 'pkg', version: '1.62.1' },
      readme: 'updated readme\n',
      expected: 'changed=false'
    },
    {
      label: 'package.json changed without .version changing',
      prev: { name: 'pkg', version: '1.62.1', description: 'before' },
      next: { name: 'pkg', version: '1.62.1', description: 'after' },
      expected: 'changed=false'
    },
    {
      label: 'package.json .version changed',
      prev: { name: 'pkg', version: '1.62.1' },
      next: { name: 'pkg', version: '1.62.2' },
      expected: 'changed=true'
    }
  ])(
    'outputs $expected when $label',
    { timeout: 15_000 },
    ({ prev, next, readme, expected }) => {
      expect(runVersionChangeGuard(prev, next, readme)).toBe(expected)
    }
  )
})

describe('IS_NIGHTLY decoupled from branch name', () => {
  it('uses explicit RELEASE_CHANNEL defaulting to stable in release-draft-create', () => {
    expect(workflow.env?.RELEASE_CHANNEL).toBe('stable')

    const buildProject = stepNamed('Build project', buildSteps)
    expect(buildProject.env?.RELEASE_CHANNEL).toBe(
      "${{ env.RELEASE_CHANNEL || 'stable' }}"
    )
    expect(buildProject.env?.IS_NIGHTLY).not.toContain('github.ref')
    expect(buildProject.run).toContain('RELEASE_CHANNEL')
    expect(buildProject.run).not.toContain('refs/heads/main')
  })

  it('exposes release_channel choice input defaulting to stable in release-recover-tag', () => {
    const channelInput =
      recoverWorkflow.on.workflow_dispatch.inputs.release_channel
    expect(channelInput).toEqual(
      expect.objectContaining({
        type: 'choice',
        default: 'stable',
        options: ['stable', 'nightly']
      })
    )

    const recoverBuild = stepNamed(
      'Build project',
      recoverWorkflow.jobs.recover.steps
    )
    expect(recoverBuild.env?.RELEASE_CHANNEL).toBe(
      "${{ inputs.release_channel || 'stable' }}"
    )
    expect(recoverBuild.env?.IS_NIGHTLY).not.toContain('inputs.branch')
    expect(recoverBuild.run).toContain('RELEASE_CHANNEL')
  })

  it.for([
    { channel: 'stable', expectedNightly: 'false', status: 0 },
    { channel: 'nightly', expectedNightly: 'true', status: 0 },
    { channel: 'canary', expectedNightly: '', status: 1 }
  ])(
    'maps RELEASE_CHANNEL=$channel via explicit case validation',
    ({ channel, expectedNightly, status }) => {
      for (const buildStep of [
        stepNamed('Build project', buildSteps),
        stepNamed('Build project', recoverWorkflow.jobs.recover.steps)
      ]) {
        const lines = (buildStep.run ?? '').split('\n')
        const caseEnd = lines.findIndex((line) => line.trim() === 'esac')
        const caseScript = [
          'set -euo pipefail',
          ...lines.slice(
            lines.findIndex((line) =>
              line.includes('case "${RELEASE_CHANNEL}"')
            ),
            caseEnd + 1
          ),
          'printf "%s" "$IS_NIGHTLY"'
        ].join('\n')

        if (status === 0) {
          const out = execFileSync('bash', ['-c', caseScript], {
            env: { ...process.env, RELEASE_CHANNEL: channel },
            encoding: 'utf8'
          })
          expect(out).toBe(expectedNightly)
        } else {
          expect(() =>
            execFileSync('bash', ['-c', caseScript], {
              env: { ...process.env, RELEASE_CHANNEL: channel },
              stdio: 'pipe'
            })
          ).toThrow()
        }
      }
    }
  )
})
