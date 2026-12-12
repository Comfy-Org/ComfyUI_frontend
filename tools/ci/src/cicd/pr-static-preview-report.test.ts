import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

const workflow = z
  .object({
    jobs: z.object({
      comment: z.object({
        steps: z.array(
          z.object({ id: z.string().optional(), run: z.string().optional() })
        )
      })
    })
  })
  .parse(
    parse(
      readFileSync('.github/workflows/pr-static-preview-report.yaml', 'utf8')
    )
  )
function resolveStepScript(): string {
  const run = workflow.jobs.comment.steps.find(
    (step) => step.id === 'preview'
  )?.run
  if (!run) throw new Error('Missing preview resolve step')
  return run
}
const script = resolveStepScript()

const SHA = 'abcdef1234567890abcdef1234567890abcdef12'
const REPOSITORY = 'Comfy-Org/ComfyUI_frontend'
const BOT = 'cloud-code-bot[bot]'

type PullRequest = { number: number; state: string; headRepo: string | null }

const openSameRepo: PullRequest = {
  number: 42,
  state: 'open',
  headRepo: REPOSITORY
}

function resolve({
  pulls = [openSameRepo],
  targetUrl = 'https://pr-42.previews.example.dev',
  sender = BOT,
  expectedSender = BOT,
  domain = 'previews.example.dev',
  sha = SHA
}: {
  pulls?: PullRequest[]
  targetUrl?: string
  sender?: string
  expectedSender?: string
  domain?: string
  sha?: string
} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'static-preview-report-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  const output = join(directory, 'output')
  const report = join(directory, 'report.md')
  writeFileSync(output, '')
  writeFileSync(
    join(directory, 'gh'),
    '#!/bin/sh\nprintf "%s" "$FAKE_PULLS"\n',
    { mode: 0o755 }
  )
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', script], {
    encoding: 'utf8',
    env: {
      PATH: `${directory}:${process.env.PATH}`,
      GITHUB_OUTPUT: output,
      REPOSITORY,
      SHA: sha,
      TARGET_URL: targetUrl,
      SENDER: sender,
      EXPECTED_SENDER: expectedSender,
      PREVIEW_DOMAIN: domain,
      REPORT_FILE: report,
      FAKE_PULLS: JSON.stringify(
        pulls.map((pull) => ({
          number: pull.number,
          state: pull.state,
          head: {
            sha: SHA,
            repo: pull.headRepo === null ? null : { full_name: pull.headRepo }
          }
        }))
      )
    }
  })
  const outputs = Object.fromEntries(
    readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(/=(.*)/s).slice(0, 2))
  )
  return { status: result.status, outputs, report }
}

describe('static preview report', () => {
  it.for([
    'https://pr-42.previews.example.dev',
    'https://pr-42.previews.example.dev/'
  ])('reports the preview of the open same-repo PR for %s', (targetUrl) => {
    const result = resolve({ targetUrl })

    expect(result.status).toBe(0)
    expect(result.outputs).toEqual({
      skip: 'false',
      number: '42',
      report: result.report
    })
    expect(readFileSync(result.report, 'utf8')).toContain(
      'Preview: https://pr-42.previews.example.dev @ `abcdef1`'
    )
  })

  it('picks the PR whose URL the status names when several share the commit', () => {
    const result = resolve({
      pulls: [openSameRepo, { ...openSameRepo, number: 43 }],
      targetUrl: 'https://pr-43.previews.example.dev'
    })

    expect(result.outputs.number).toBe('43')
  })

  it.for([
    {
      case: 'the domain is still the placeholder',
      domain: 'PREVIEW_DOMAIN_TBD.example'
    },
    { case: 'no sender is configured', expectedSender: '' },
    { case: 'another account sent the status', sender: 'someone-else' },
    { case: 'the SHA is abbreviated', sha: 'abcdef1' },
    {
      case: 'the URL names another PR',
      targetUrl: 'https://pr-7.previews.example.dev'
    },
    {
      case: 'the URL names another host',
      targetUrl: 'https://pr-42.evil.example'
    },
    { case: 'the PR is closed', pulls: [{ ...openSameRepo, state: 'closed' }] },
    {
      case: 'the PR comes from a fork',
      pulls: [{ ...openSameRepo, headRepo: 'someone/ComfyUI_frontend' }]
    },
    {
      case: 'the fork was deleted',
      pulls: [{ ...openSameRepo, headRepo: null }]
    },
    { case: 'no PR has the commit', pulls: [] }
  ])('writes nothing when $case', ({ case: _, ...scenario }) => {
    const result = resolve(scenario)

    expect(result.status).toBe(0)
    expect(result.outputs).toEqual({ skip: 'true' })
  })

  it('fails on a domain that is not a host name', () => {
    const result = resolve({ domain: 'example.dev/evil' })

    expect(result.status).toBe(1)
    expect(result.outputs).toEqual({})
  })
})
