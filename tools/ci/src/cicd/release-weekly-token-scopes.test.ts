import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

interface WorkflowStep {
  name?: string
  if?: string
  uses?: string
  'continue-on-error'?: boolean | string
  run?: string
  env?: Record<string, string>
}

interface Workflow {
  jobs?: Record<string, { if?: string; steps?: WorkflowStep[] }>
}

const WORKFLOW = '.github/workflows/release-weekly-comfyui.yaml'

const stripComments = (run: string) =>
  run
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')

function stepNamed(name: string) {
  const workflow = parse(readFileSync(WORKFLOW, 'utf8')) as Workflow
  const step = Object.values(workflow.jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .find((s) => s.name === name)

  expect(step).toBeDefined()
  const run = stripComments(step!.run ?? '').replace(/\\\n\s*/g, ' ')
  return { env: step!.env ?? {}, if: step!.if ?? '', run }
}

describe('weekly ComfyUI release PR refresh', () => {
  it('runs under PR_GH_TOKEN, which does not carry read:org', () => {
    expect(stepNamed('Create PR to ComfyUI').env.GH_TOKEN).toBe(
      '${{ secrets.PR_GH_TOKEN }}',
    )
  })

  it('never calls `gh pr edit`, which needs read:org', () => {
    expect(stepNamed('Create PR to ComfyUI').run).not.toMatch(/\bgh pr edit\b/)
  })

  it('refreshes the existing PR title and body over REST', () => {
    const { run } = stepNamed('Create PR to ComfyUI')

    expect(run).toMatch(
      /gh-retry\.sh api[^\n]*--method PATCH[^\n]*repos\/Comfy-Org\/ComfyUI\/pulls\/\$\{?EXISTING_PR\}?/,
    )
    expect(run).toMatch(/-f title=/)
    expect(run).toMatch(/-F body=@\.\.\/pr-body\.txt/)
  })
})

describe('weekly ComfyUI release bump PR leaves draft', () => {
  it('opens the PR only after PyPI publication and marks it ready only when the bump ran', () => {
    const workflow = parse(readFileSync(WORKFLOW, 'utf8')) as Workflow
    expect(workflow.jobs?.['create-comfyui-pr']?.if).toContain(
      "needs.publish-pypi.result == 'success'",
    )
    expect(stepNamed('Mark the bump PR ready for review').if).toBe(
      "steps.create-pr.outputs.skipped != 'true'",
    )
  })

  it('clears the draft flag through GraphQL, not REST or `gh pr ready`', () => {
    const { run } = stepNamed('Mark the bump PR ready for review')

    expect(run).toMatch(/markPullRequestReadyForReview/)
    expect(run).not.toMatch(/\bgh pr ready\b/)
    expect(run).not.toMatch(/\bgh pr edit\b/)
  })

  it('runs under PR_GH_TOKEN', () => {
    expect(stepNamed('Mark the bump PR ready for review').env.GH_TOKEN).toBe(
      '${{ secrets.PR_GH_TOKEN }}',
    )
  })
})

describe('weekly PyPI publication', () => {
  it('fails the publish job until the uploaded version is installable', () => {
    const workflow = parse(readFileSync(WORKFLOW, 'utf8')) as Workflow
    const steps = workflow.jobs?.['publish-pypi']?.steps ?? []
    const upload = steps.findIndex((step) =>
      step.uses?.startsWith('pypa/gh-action-pypi-publish@'),
    )
    const wait = steps.findIndex(
      (step) => step.run === '$RUNNER_TEMP/cicd/wait-for-pypi-version.sh',
    )

    expect(upload).toBeGreaterThanOrEqual(0)
    expect(wait).toBeGreaterThan(upload)
    expect(steps[wait]).not.toHaveProperty('continue-on-error')
    expect(steps[wait]).not.toHaveProperty('if')
    expect(workflow.jobs?.['publish-pypi']).not.toHaveProperty(
      'continue-on-error',
    )
  })
})
