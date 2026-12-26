import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

import { renderTemplate } from './github-expression'

const { steps } = z
  .object({
    jobs: z.object({
      'deploy-and-comment-forked-pr': z.object({
        steps: z.array(
          z.object({
            name: z.string().optional(),
            run: z.string().optional(),
            env: z.record(z.string(), z.string()).optional(),
          }),
        ),
      }),
    }),
  })
  .parse(
    parse(readFileSync('.github/workflows/ci-tests-e2e-forks.yaml', 'utf8')),
  ).jobs['deploy-and-comment-forked-pr']

const deployStep = z
  .object({ run: z.string(), env: z.record(z.string(), z.string()) })
  .parse(
    steps.find(
      ({ name }) =>
        name === 'Handle Test Completion — deploy and generate section',
    ),
  )

const reportFiles = ['data/trace.zip', 'index.html']
const pagesControlFiles = [
  '_headers',
  '_redirects',
  '_routes.json',
  '_worker.js',
  'functions/index.js',
]

function deployForkReports(prNumber: string) {
  const root = mkdtempSync(join(tmpdir(), 'fork-playwright-deploy-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  cpSync(import.meta.dirname, join(root, 'tools/ci/src/cicd'), {
    recursive: true,
  })

  for (const project of ['chromium-merged', 'cloud']) {
    const report = join(root, 'reports', `playwright-report-${project}`)
    mkdirSync(join(report, 'functions'), { recursive: true })
    mkdirSync(join(report, 'data'))
    for (const file of [...reportFiles, ...pagesControlFiles])
      writeFileSync(join(report, file), '')
  }

  const bin = join(root, 'bin')
  const branchLog = join(root, 'branches.log')
  const uploadLog = join(root, 'uploads.log')
  const stubs = {
    wrangler: `#!/bin/bash
printf '%s\\n' "$@" | sed -n 's/^--branch=//p' >> "${branchLog}"
(cd "$3" && find . -type f | sed "s|^\\.|$(basename "$3")|") >> "${uploadLog}"
echo "https://abc.pages.dev"
`,
    tsx: `#!/bin/bash\necho '{}'\n`,
  }
  mkdirSync(bin)
  for (const [name, content] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), content)
    chmodSync(join(bin, name), 0o755)
  }

  const context = {
    github: {
      token: 'token',
      repository: 'Comfy-Org/ComfyUI_frontend',
      server_url: 'https://github.com',
      run_id: 1,
      event: { workflow_run: { head_branch: 'main', head_sha: 'sha' } },
    },
    secrets: {
      CLOUDFLARE_API_TOKEN: 'token',
      CLOUDFLARE_ACCOUNT_ID: 'account',
    },
    steps: { pr: { outputs: { number: prNumber } } },
  }
  const env = Object.fromEntries(
    Object.entries(deployStep.env).map(([name, value]) => [
      name,
      renderTemplate(value, context),
    ]),
  )
  const { status } = spawnSync(
    'bash',
    ['-e', '-c', renderTemplate(deployStep.run, context)],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...env,
        PATH: `${bin}:${process.env.PATH}`,
        GITHUB_REPOSITORY: context.github.repository,
      },
    },
  )
  const readLines = (file: string) =>
    existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').sort() : []

  return {
    status,
    branches: readLines(branchLog),
    uploads: readLines(uploadLog),
  }
}

describe('fork Playwright report deploy', () => {
  it('deploys a fork branch named main to the PR preview branch', () => {
    const { status, branches } = deployForkReports('42')

    expect(branches).toEqual(['fork-pr-42', 'fork-pr-42'])
    expect(status).toBe(0)
  })

  it('uploads every report without Pages control files', () => {
    const { uploads } = deployForkReports('42')

    expect(uploads).toEqual([
      ...reportFiles.map((file) => `playwright-report-chromium/${file}`),
      ...reportFiles.map((file) => `playwright-report-cloud/${file}`),
    ])
  })

  it('refuses to deploy when the branch is not a valid PR preview branch', () => {
    const { status, branches } = deployForkReports('0')

    expect(status).not.toBe(0)
    expect(branches).toEqual([])
  })
})
