import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

import { evaluateExpression } from './github-expression'

const step = z.object({
  id: z.string().optional(),
  run: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
})
const workflow = z
  .object({
    jobs: z.record(
      z.string(),
      z.object({ if: z.string(), steps: z.array(step) }),
    ),
  })
  .parse(
    parse(
      readFileSync('.github/workflows/cloud-dispatch-cleanup.yaml', 'utf8'),
    ),
  )

const dispatchJobs = Object.entries(workflow.jobs)
  .filter(([name]) => name !== 'auth-scope')
  .map(([name, job]) => {
    const payload = job.steps.find((s) => s.id === 'payload')?.run
    const dispatch = job.steps.find((s) => s.with?.['event-type'])
    if (!payload || !dispatch) throw new Error(`Malformed job ${name}`)
    return { name, payload, eventType: dispatch.with?.['event-type'] }
  })

function runPayload(script: string, prNumber: string) {
  const directory = mkdtempSync(join(tmpdir(), 'cloud-cleanup-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  const output = join(directory, 'output')
  writeFileSync(output, '')
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', script], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      PR_NUMBER: prNumber,
      GITHUB_OUTPUT: output,
    },
  })
  return { status: result.status, output: readFileSync(output, 'utf8') }
}

describe('cloud cleanup dispatch', () => {
  it('sends the environment and the static preview teardown events', () => {
    const eventTypes = dispatchJobs.map((job) => job.eventType)
    expect(eventTypes).toEqual(
      expect.arrayContaining([
        'frontend-preview-cleanup',
        'frontend-static-preview-cleanup',
      ]),
    )
    expect(eventTypes).toHaveLength(2)
  })

  describe.for(dispatchJobs)('$name payload', ({ payload }) => {
    it('carries only the PR number as JSON', () => {
      const result = runPayload(payload, '42')
      expect(result.status).toBe(0)
      expect(result.output).toBe('json={"pr_number":"42"}\n')
    })

    it.for(['', '0', '042', '42 --dry-run', '42"}', '1234567890'])(
      'refuses %j without writing a payload',
      (prNumber) => {
        const result = runPayload(payload, prNumber)
        expect(result.status).toBe(1)
        expect(result.output).toBe('')
      },
    )
  })
})

const REPOSITORY = 'Comfy-Org/ComfyUI_frontend'

type CloseEvent = {
  action?: string
  labels?: string[]
  removedLabel?: string
  headRepo?: string | null
  author?: string
  sender?: string
  authRequired?: boolean | 'skipped' | 'failure'
}

function runsFor(
  job: string,
  {
    action = 'closed',
    labels = [],
    removedLabel,
    headRepo = REPOSITORY,
    author = 'contributor',
    authRequired = 'skipped',
    sender = 'contributor',
  }: CloseEvent,
) {
  return evaluateExpression(workflow.jobs[job].if, {
    cancelled: () => false,
    needs: {
      'auth-scope': {
        result: typeof authRequired === 'boolean' ? 'success' : authRequired,
        outputs: {
          required:
            typeof authRequired === 'boolean' ? String(authRequired) : '',
        },
      },
    },
    github: {
      repository: REPOSITORY,
      event: {
        action,
        label: removedLabel === undefined ? undefined : { name: removedLabel },
        sender: { login: sender },
        pull_request: {
          user: { login: author },
          labels: labels.map((name) => ({ name })),
          head: {
            repo:
              headRepo === null
                ? null
                : { full_name: headRepo, fork: headRepo !== REPOSITORY },
          },
        },
      },
    },
  })
}

describe('static preview teardown eligibility', () => {
  it.for<CloseEvent & { case: string; dispatches: boolean }>([
    { case: 'an unlabeled same-repo PR closes', dispatches: true },
    {
      case: 'a labeled same-repo PR closes',
      labels: ['preview'],
      dispatches: true,
    },
    {
      case: 'a preview label is removed',
      action: 'unlabeled',
      labels: [],
      removedLabel: 'preview',
      dispatches: false,
    },
    {
      case: 'a fork PR closes',
      headRepo: 'someone/ComfyUI_frontend',
      dispatches: false,
    },
    {
      case: 'a PR whose fork was deleted closes',
      headRepo: null,
      dispatches: false,
    },
    {
      case: 'a Dependabot PR closes',
      author: 'dependabot[bot]',
      dispatches: false,
    },
    {
      case: 'Dependabot closes a PR it superseded',
      sender: 'dependabot[bot]',
      dispatches: false,
    },
  ])('$case: dispatches $dispatches', ({ case: _, dispatches, ...event }) => {
    expect(runsFor('static-preview', event)).toBe(dispatches)
  })

  it.for<CloseEvent & { case: string; dispatches: boolean }>([
    { case: 'an unlabeled PR closes', dispatches: true },
    {
      case: 'auth still needs the preview',
      action: 'unlabeled',
      removedLabel: 'preview',
      authRequired: true,
      dispatches: false,
    },
    {
      case: 'scope detection failed',
      action: 'unlabeled',
      removedLabel: 'preview',
      authRequired: 'failure',
      dispatches: false,
    },
    {
      case: 'the last label is removed without auth changes',
      action: 'unlabeled',
      removedLabel: 'preview',
      authRequired: false,
      dispatches: true,
    },
    {
      case: 'another preview label remains',
      action: 'unlabeled',
      removedLabel: 'preview',
      labels: ['preview-gpu'],
      authRequired: false,
      dispatches: false,
    },
    { case: 'a labeled PR closes', labels: ['preview-gpu'], dispatches: true },
    {
      case: 'a preview label is removed',
      action: 'unlabeled',
      removedLabel: 'preview-cpu',
      dispatches: true,
    },
    {
      case: 'another label is removed',
      action: 'unlabeled',
      removedLabel: 'bug',
      dispatches: false,
    },
    {
      case: 'a labeled fork PR closes',
      labels: ['preview'],
      headRepo: 'someone/ComfyUI_frontend',
      dispatches: false,
    },
  ])(
    'environment teardown when $case: dispatches $dispatches',
    ({ case: _, dispatches, ...event }) => {
      expect(runsFor('dispatch', event)).toBe(dispatches)
    },
  )
})
