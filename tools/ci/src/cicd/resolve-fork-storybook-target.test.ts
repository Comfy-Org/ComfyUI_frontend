import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

const SCRIPT = path.join(
  import.meta.dirname,
  'resolve-fork-storybook-target.sh',
)
const REPOSITORY = 'Comfy-Org/ComfyUI_frontend'
const FORK = 'someone/ComfyUI_frontend'
const HEAD_SHA = 'a'.repeat(40)

interface PullRequest {
  number: number
  state: string
  base: { repo: { full_name: string } }
  head: { sha: string; repo: { full_name: string } | null }
}

const forkPr = (overrides: Partial<PullRequest> = {}): PullRequest => ({
  number: 42,
  state: 'open',
  base: { repo: { full_name: REPOSITORY } },
  head: { sha: HEAD_SHA, repo: { full_name: FORK } },
  ...overrides,
})

function resolveTarget(pr: PullRequest, env: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fork-storybook-target-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const binDir = path.join(dir, 'bin')
  mkdirSync(binDir)
  const requestLog = path.join(dir, 'requests')
  writeFileSync(requestLog, '')
  const ghPath = path.join(binDir, 'gh')
  writeFileSync(
    ghPath,
    `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(requestLog)}, process.argv.slice(2).join(' ') + '\\n')
process.stdout.write(${JSON.stringify(JSON.stringify(pr))})
`,
  )
  chmodSync(ghPath, 0o755)
  const outputFile = path.join(dir, 'output')
  writeFileSync(outputFile, '')

  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_OUTPUT: outputFile,
      RESOLVED_PR_NUMBER: '42',
      RUN_HEAD_SHA: HEAD_SHA,
      RUN_HEAD_REPOSITORY: FORK,
      ...env,
    },
  })

  return {
    status: result.status,
    stderr: result.stderr,
    requests: readFileSync(requestLog, 'utf8'),
    outputs: Object.fromEntries(
      readFileSync(outputFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => line.split('=', 2) as [string, string]),
    ),
  }
}

describe('resolve-fork-storybook-target.sh', () => {
  it('derives the fork-pr branch from the verified PR number', () => {
    const result = resolveTarget(forkPr())

    expect(result.status).toBe(0)
    expect(result.requests).toContain(`repos/${REPOSITORY}/pulls/42`)
    expect(result.outputs).toEqual({
      number: '42',
      branch: 'fork-pr-42',
      project: 'comfy-storybook',
    })
  })

  it('uses the configured fork Pages project', () => {
    const result = resolveTarget(forkPr(), {
      STORYBOOK_PAGES_PROJECT: 'comfy-storybook-forks',
    })

    expect(result.status).toBe(0)
    expect(result.outputs.project).toBe('comfy-storybook-forks')
  })

  it.for([
    ['a non-numeric PR number', forkPr(), { RESOLVED_PR_NUMBER: 'main' }],
    ['a PR number with a suffix', forkPr(), { RESOLVED_PR_NUMBER: '42;main' }],
    ['a zero PR number', forkPr(), { RESOLVED_PR_NUMBER: '0' }],
    ['a short head SHA', forkPr(), { RUN_HEAD_SHA: 'abc123' }],
    [
      'an invalid Pages project',
      forkPr(),
      { STORYBOOK_PAGES_PROJECT: 'comfy storybook' },
    ],
    ['a different PR from the API', forkPr({ number: 43 }), {}],
    ['a closed PR', forkPr({ state: 'closed' }), {}],
    [
      'a PR against another repository',
      forkPr({ base: { repo: { full_name: 'other/repo' } } }),
      {},
    ],
    [
      'a PR whose head moved',
      forkPr({ head: { sha: 'b'.repeat(40), repo: { full_name: FORK } } }),
      {},
    ],
    [
      'a PR from a different fork',
      forkPr({
        head: { sha: HEAD_SHA, repo: { full_name: 'other/ComfyUI_frontend' } },
      }),
      {},
    ],
    [
      'a PR whose fork was deleted',
      forkPr({ head: { sha: HEAD_SHA, repo: null } }),
      {},
    ],
    [
      'a same-repository PR',
      forkPr({ head: { sha: HEAD_SHA, repo: { full_name: REPOSITORY } } }),
      { RUN_HEAD_REPOSITORY: REPOSITORY },
    ],
  ] as const)('refuses %s', ([, pr, env]) => {
    const result = resolveTarget(pr, env)

    expect(result.status).not.toBe(0)
    expect(result.outputs).toEqual({})
  })
})
