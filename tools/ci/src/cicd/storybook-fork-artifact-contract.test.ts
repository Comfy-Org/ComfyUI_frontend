import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

interface WorkflowStep {
  name?: string
  if?: string
  uses?: string
  run?: string
  env?: Record<string, string>
  with?: {
    name?: string
    path?: string
    github_token?: string
    run_id?: string
    if_no_artifact_found?: string
  }
}

interface WorkflowJob {
  if?: string
  steps?: WorkflowStep[]
}

interface Workflow {
  jobs?: Record<string, WorkflowJob>
}

const readWorkflow = (path: string) =>
  parse(readFileSync(path, 'utf8')) as Workflow

const findStep = (workflow: Workflow, name: string) => {
  const step = Object.values(workflow.jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .find((step) => step.name === name)

  expect(step, `Missing workflow step: ${name}`).toBeDefined()
  return step!
}

describe('fork Storybook artifact contract', () => {
  it('uploads the artifact consumed by the trusted fork deployment workflow', () => {
    const producer = readWorkflow('.github/workflows/ci-tests-storybook.yaml')
    const consumer = readWorkflow(
      '.github/workflows/ci-tests-storybook-forks.yaml',
    )
    const upload = findStep(producer, 'Upload Storybook build')
    const download = findStep(consumer, 'Download and Deploy Storybook')

    expect(upload.uses).toMatch(/^actions\/upload-artifact@/)
    expect(upload.if).toBe('success()')
    expect(download.uses).toMatch(/^dawidd6\/action-download-artifact@/)
    expect(download.with?.name).toBe(upload.with?.name)
    expect(download.with?.github_token).toBe('${{ secrets.GITHUB_TOKEN }}')
    expect(download.with?.run_id).toBe('${{ github.event.workflow_run.id }}')
    expect(download.with?.if_no_artifact_found).toBe('warn')
  })

  it('strips server-side code from the downloaded artifact before deploying it', () => {
    const consumer = readWorkflow(
      '.github/workflows/ci-tests-storybook-forks.yaml',
    )
    const steps = Object.values(consumer.jobs ?? {}).flatMap(
      (job) => job.steps ?? [],
    )
    const download = findStep(consumer, 'Download and Deploy Storybook')
    const sanitize = findStep(
      consumer,
      'Strip server-side code from the fork artifact',
    )
    const deploy = findStep(
      consumer,
      'Handle Storybook Completion — deploy and generate section',
    )

    expect(sanitize.run).toContain('sanitize-fork-storybook-artifact.sh')
    expect(sanitize.env?.FORK_STORYBOOK_DIR).toBe(download.with?.path)
    expect(deploy.env?.STORYBOOK_DIR).toBe(download.with?.path)
    expect(steps.indexOf(download)).toBeLessThan(steps.indexOf(sanitize))
    expect(steps.indexOf(sanitize)).toBeLessThan(steps.indexOf(deploy))
  })

  it('deploys only to the branch derived from the verified PR number', () => {
    const consumer = readWorkflow(
      '.github/workflows/ci-tests-storybook-forks.yaml',
    )
    const deploy = findStep(
      consumer,
      'Handle Storybook Completion — deploy and generate section',
    )

    expect(deploy.env?.DEPLOY_BRANCH).toBe('${{ steps.target.outputs.branch }}')
    expect(deploy.env).not.toHaveProperty('BRANCH_NAME')
    const steps = Object.values(consumer.jobs ?? {}).flatMap(
      (job) => job.steps ?? [],
    )
    expect(JSON.stringify(steps)).not.toContain('head_branch')
    expect(deploy.run).not.toContain('${{')
  })

  it('pins every remote action in the privileged job by commit SHA', () => {
    const consumer = readWorkflow(
      '.github/workflows/ci-tests-storybook-forks.yaml',
    )
    const remoteUses = Object.values(consumer.jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .flatMap((step) => (step.uses ? [step.uses] : []))
      .filter((uses) => !uses.startsWith('./'))

    expect(remoteUses.length).toBeGreaterThan(0)
    for (const uses of remoteUses) {
      expect(uses).toMatch(/@[0-9a-f]{40}$/)
    }
  })
})
