import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

const WORKFLOW_PATH = '.github/workflows/pr-static-preview.yaml'
const HEAD_SHA = 'a'.repeat(40)

const workflowText = readFileSync(WORKFLOW_PATH, 'utf8')
const workflow = z
  .object({
    on: z.record(z.string(), z.unknown()),
    permissions: z.record(z.string(), z.string()),
    jobs: z.object({
      gate: z.object({}).passthrough(),
      dispatch: z.object({
        environment: z.string(),
        steps: z.array(
          z.object({
            run: z.string().optional(),
            with: z.record(z.string(), z.string()).optional(),
          }),
        ),
      }),
    }),
  })
  .parse(parse(workflowText))

function findPayloadScript(): string {
  const run = workflow.jobs.dispatch.steps.find((step) => step.run)?.run
  if (!run) throw new Error('Missing static preview payload step')
  return run
}

const payloadScript = findPayloadScript()

function runPayload(env: {
  PR_NUMBER: string
  HEAD_SHA: string
  BRANCH: string
}) {
  const directory = mkdtempSync(join(tmpdir(), 'pr-static-preview-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  const output = join(directory, 'output')
  writeFileSync(output, '')
  const result = spawnSync(
    'bash',
    ['--noprofile', '--norc', '-c', payloadScript],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        ASSET_CACHE_BUST: 'cache-salt',
        ...env,
      },
    },
  )
  return { result, output: readFileSync(output, 'utf8') }
}

describe('static preview workflow', () => {
  it('runs only on pull_request with no workflow-level permissions', () => {
    expect(Object.keys(workflow.on)).toEqual(['pull_request'])
    expect(workflow.permissions).toEqual({})
  })

  it('reads the dispatch token only in the pr-preview environment job', () => {
    expect(workflow.jobs.dispatch.environment).toBe('pr-preview')
    expect(workflowText.match(/CLOUD_DISPATCH_TOKEN/g)).toHaveLength(1)
    expect(JSON.stringify(workflow.jobs.gate)).not.toContain(
      'CLOUD_DISPATCH_TOKEN',
    )
  })
})

describe('static preview dispatch payload', () => {
  it('sends a static-mode payload for the PR head', () => {
    const { result, output } = runPayload({
      PR_NUMBER: '42',
      HEAD_SHA,
      BRANCH: 'feature/say-"hi"',
    })

    expect(result.status).toBe(0)
    const json = output.trim().replace(/^json=/, '')
    expect(JSON.parse(json)).toEqual({
      mode: 'static',
      ref: HEAD_SHA,
      head_sha: HEAD_SHA,
      branch: 'feature/say-"hi"',
      pr_number: '42',
      variant: '',
      asset_cache_bust: 'cache-salt',
    })
  })

  it.for([
    { name: 'branch main', env: { PR_NUMBER: '42', HEAD_SHA, BRANCH: 'main' } },
    {
      name: 'branch refs/heads/main',
      env: { PR_NUMBER: '42', HEAD_SHA, BRANCH: 'refs/heads/main' },
    },
    { name: 'an empty branch', env: { PR_NUMBER: '42', HEAD_SHA, BRANCH: '' } },
    {
      name: 'an empty PR number',
      env: { PR_NUMBER: '', HEAD_SHA, BRANCH: 'x' },
    },
    { name: 'PR number 0', env: { PR_NUMBER: '0', HEAD_SHA, BRANCH: 'x' } },
    {
      name: 'a non-numeric PR number',
      env: { PR_NUMBER: '4a', HEAD_SHA, BRANCH: 'x' },
    },
    {
      name: 'a short SHA',
      env: { PR_NUMBER: '42', HEAD_SHA: 'abc123', BRANCH: 'x' },
    },
  ])('refuses $name without writing a payload', ({ env }) => {
    const { result, output } = runPayload(env)

    expect(result.status).toBe(1)
    expect(result.stdout).toContain('Refusing static preview dispatch')
    expect(output).toBe('')
  })
})
