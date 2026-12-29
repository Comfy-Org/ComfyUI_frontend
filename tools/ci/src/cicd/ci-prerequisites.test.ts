import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { assert, describe, expect, it } from 'vitest'
import { parse, parseAllDocuments } from 'yaml'
import { z } from 'zod'

const workflowSchema = z.object({
  on: z.record(z.string(), z.unknown()),
  jobs: z.record(
    z.string(),
    z.object({
      name: z.string().optional(),
      needs: z.union([z.string(), z.array(z.string())]).optional(),
      if: z.string().optional(),
      uses: z.string().optional(),
      steps: z
        .array(
          z.object({
            id: z.string().optional(),
            if: z.string().optional(),
            run: z.string().optional(),
            uses: z.string().optional(),
            with: z.record(z.string(), z.unknown()).optional(),
            env: z.record(z.string(), z.string()).optional(),
          }),
        )
        .optional(),
    }),
  ),
})

function workflow(file: string) {
  return workflowSchema.parse(
    parse(readFileSync(`.github/workflows/${file}`, 'utf8')),
  )
}

const pipeline = workflow('ci-tests-e2e.yaml')

it.for([
  ['ci-tests-e2e.yaml', 'merge-reports'],
  ['ci-playwright-videos.yaml', 'report'],
])('%s report merging uses the repository pnpm version', ([file, job]) => {
  const steps = workflow(file).jobs[job].steps ?? []
  const installIndex = steps.findIndex((step) =>
    step.uses?.startsWith('pnpm/action-setup@'),
  )
  expect(installIndex).toBeGreaterThan(0)
  expect(steps[installIndex].with ?? {}).not.toHaveProperty('version')
  expect(steps.slice(0, installIndex)).toContainEqual(
    expect.objectContaining({
      uses: expect.stringMatching(/^actions\/checkout@/),
      with: expect.objectContaining({
        'sparse-checkout': expect.stringMatching(/^\/package\.json$/m),
        'sparse-checkout-cone-mode': false,
      }),
    }),
  )
})

it.for(['comment-on-pr-start', 'deploy-and-comment'])(
  '%s does not write the PR report after its run is cancelled',
  (job) => {
    const condition = pipeline.jobs[job].if ?? ''
    expect(condition).toMatch(/!cancelled\(\)/)
    expect(condition).not.toMatch(/\balways\(\)/)
  },
)

function lockfileWithPlaywright(catalogVersion: string, rootVersion: string) {
  return [
    'catalogs:',
    '  default:',
    "    '@playwright/test':",
    '      specifier: ^1.0.0',
    `      version: ${catalogVersion}`,
    'importers:',
    '  .:',
    '    devDependencies:',
    "      '@playwright/test':",
    '        specifier: ^1.0.0',
    `        version: ${rootVersion}`,
    '  apps/website:',
    '    devDependencies:',
    "      '@playwright/test':",
    '        specifier: ^1.0.0',
    '        version: 9.9.9',
    'packages:',
    '',
  ].join('\n')
}

function readLockedPlaywrightVersion(lockfile: string) {
  const step = pipeline.jobs['merge-reports'].steps?.find(
    (candidate) => candidate.id === 'playwright-version',
  )
  if (!step?.run) throw new Error('Missing Playwright version step')
  const dir = mkdtempSync(join(tmpdir(), 'playwright-version-'))
  try {
    writeFileSync(join(dir, 'pnpm-lock.yaml'), lockfile)
    const output = join(dir, 'output')
    writeFileSync(output, '')
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-c', step.run],
      {
        cwd: dir,
        env: { PATH: process.env.PATH, GITHUB_OUTPUT: output },
        encoding: 'utf8',
      },
    )
    return { status: result.status, output: readFileSync(output, 'utf8') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('merge-reports Playwright version', () => {
  it.for([
    [
      'root importer version',
      lockfileWithPlaywright('1.2.0', '1.3.0'),
      0,
      'version=1.3.0\n',
    ],
    [
      'peer suffix stripped',
      lockfileWithPlaywright('1.2.0', '1.3.0(foo@1.0.0)'),
      0,
      'version=1.3.0\n',
    ],
    [
      'missing root entry',
      'importers:\n  .:\n    devDependencies: {}\n',
      1,
      '',
    ],
    [
      'root entry without a version',
      [
        'importers:',
        '  .:',
        '    devDependencies:',
        "      '@playwright/test':",
        '        specifier: ^1.0.0',
        "      '@vitest/ui':",
        '        specifier: ^1.0.0',
        '        version: 9.9.9',
        '',
      ].join('\n'),
      1,
      '',
    ],
  ] as const)('%s', ([, lockfile, status, output]) => {
    expect(readLockedPlaywrightVersion(lockfile)).toEqual({ status, output })
  })

  it('checks out the lockfile it reads', () => {
    expect(pipeline.jobs['merge-reports'].steps).toContainEqual(
      expect.objectContaining({
        uses: expect.stringMatching(/^actions\/checkout@/),
        with: expect.objectContaining({
          'sparse-checkout': expect.stringMatching(/^\/pnpm-lock\.yaml$/m),
        }),
      }),
    )
  })

  it.for([
    ['merge-reports', 'dlx @playwright/test@1.3.0', './all-blob-reports'],
    ['playwright-tests', 'exec playwright', './blob-report'],
  ])('merges both reports once for %s', ([job, command, blobs]) => {
    const step = pipeline.jobs[job].steps?.find((candidate) =>
      candidate.run?.includes('merge-reports'),
    )
    assert(step?.run, 'Missing merge-reports step')
    expect(step.env).toEqual(
      job === 'merge-reports'
        ? {
            PLAYWRIGHT_VERSION:
              '${{ steps.playwright-version.outputs.version }}',
          }
        : undefined,
    )
    const dir = mkdtempSync(join(tmpdir(), 'merge-reports-'))
    try {
      const calls = join(dir, 'calls')
      writeFileSync(
        join(dir, 'pnpm'),
        `#!/bin/bash\necho "\${PLAYWRIGHT_JSON_OUTPUT_NAME:-} $*" >> "${calls}"\n`,
        { mode: 0o755 },
      )
      const result = spawnSync(
        'bash',
        ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run],
        {
          cwd: dir,
          env: {
            PATH: `${dir}:${process.env.PATH}`,
            PLAYWRIGHT_VERSION: '1.3.0',
          },
          encoding: 'utf8',
        },
      )
      expect(result.status).toBe(0)
      expect(readFileSync(calls, 'utf8')).toBe(
        `playwright-report/report.json ${command} merge-reports --reporter=${job === 'merge-reports' ? 'html,json,junit' : 'html,json'} ${blobs}\n`,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('matches the root importer in the repository lockfile', () => {
    const lockfile = readFileSync('pnpm-lock.yaml', 'utf8')
    const root = z
      .object({
        importers: z.object({
          '.': z.object({
            devDependencies: z.object({
              '@playwright/test': z.object({ version: z.string() }),
            }),
          }),
        }),
      })
      .parse(parseAllDocuments(lockfile).at(-1)?.toJSON())
    expect(readLockedPlaywrightVersion(lockfile)).toEqual({
      status: 0,
      output: `version=${root.importers['.'].devDependencies['@playwright/test'].version.replace(/\(.*/, '')}\n`,
    })
  })
})

function verdict(
  job: string,
  env: Record<string, string>,
  stepId = 'matrix-verdict',
) {
  const steps = pipeline.jobs[job].steps
  const script =
    job === 'e2e-status'
      ? steps?.find((step) => step.id === stepId)?.run
      : steps?.[0].run
  if (!script) throw new Error(`Missing verdict script for ${job}`)
  return spawnSync(
    'bash',
    ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script],
    {
      env: { PATH: process.env.PATH, ...env },
      encoding: 'utf8',
    },
  ).status
}

describe('candidate prerequisites', () => {
  it('limits selection and enforcement to the same eligible PRs', () => {
    const scope = pipeline.jobs['auth-scope'].if
    expect(scope).toContain("github.repository == 'Comfy-Org/ComfyUI_frontend'")
    expect(scope).toContain(
      "github.event.pull_request.user.login != 'dependabot[bot]'",
    )
    expect(scope).toContain(
      'github.event.pull_request.head.repo.full_name == github.repository',
    )
    expect(
      pipeline.jobs['e2e-status'].steps?.find(
        (step) => step.id === 'auth-verdict',
      )?.if,
    ).toBe(scope)
  })

  it('keeps required previews on unlabel and cleans up manual and closed previews', () => {
    const { dispatch, 'auth-scope': scope } = workflow(
      'cloud-dispatch-cleanup.yaml',
    ).jobs
    expect(dispatch.if).not.toContain('dependabot')
    expect(dispatch.if).toContain(
      'github.event.pull_request.head.repo.fork == false',
    )
    expect(dispatch.if).toContain("github.event.action == 'closed' ||")
    for (const label of ['preview', 'preview-cpu', 'preview-gpu']) {
      expect(dispatch.if).toContain(
        `!contains(github.event.pull_request.labels.*.name, '${label}')`,
      )
    }
    expect(dispatch.needs).toBe('auth-scope')
    expect(dispatch.if).toContain(
      "needs.auth-scope.result == 'skipped' || needs.auth-scope.outputs.required == 'false'",
    )
    expect(scope.if).toContain("github.event.action == 'unlabeled'")
    expect(scope.if).toContain(
      "github.event.pull_request.user.login != 'dependabot[bot]'",
    )
    expect(scope.steps).toEqual(pipeline.jobs['auth-scope'].steps)
  })

  it('forwards the configured asset cache value to the automatic build', () => {
    const payload = pipeline.jobs['wait-for-preview'].steps?.find(
      (step) => step.id === 'preview',
    )
    if (!payload?.run) throw new Error('Missing preview payload')
    const dir = mkdtempSync(join(tmpdir(), 'preview-payload-'))
    try {
      const output = join(dir, 'output')
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', payload.run], {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          ASSET_CACHE_BUST: '20261213',
          AUTH_REQUEST: '42-2',
          GITHUB_OUTPUT: output,
        },
      })
      expect(result.status).toBe(0)
      expect(readFileSync(output, 'utf8')).toContain('"auth_request":"42-2"')
      expect(readFileSync(output, 'utf8')).toContain(
        '"asset_cache_bust":"20261213"',
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    expect(payload.env?.ASSET_CACHE_BUST).toBe('${{ vars.ASSET_CACHE_BUST }}')
  })

  it('waits for the matching test run across newer edits and other PRs', () => {
    const step = workflow('ci-playwright-videos.yaml').jobs[
      'wait-for-e2e'
    ].steps?.at(-1)
    if (!step?.run || !step.env?.RUN_NAME) throw new Error('Missing E2E lookup')
    const result = spawnSync(
      'bash',
      [
        '-eo',
        'pipefail',
        '-c',
        `
      gh() {
        case "$1" in
          api) echo '[{"workflow_runs":[{"display_title":"E2E metadata for 17","id":3},{"display_title":"E2E tests for 29","id":2}]},{"workflow_runs":[{"display_title":"E2E tests for 17","id":1}]}]' ;;
          run) echo "$*" >&2 ;;
        esac
      }
      sleep() { exit 1; }
      ${step.run}
    `,
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          RUN_NAME: step.env.RUN_NAME.replace(
            '${{ github.event.pull_request.number }}',
            '17',
          ),
        },
      },
    )
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('run watch 1 ')
  })

  it('rechecks retargeted PRs without replacing required checks on metadata edits', () => {
    expect(pipeline.on.pull_request).toMatchObject({
      types: expect.arrayContaining([
        'opened',
        'reopened',
        'synchronize',
        'edited',
      ]),
    })
    for (const job of ['lint-and-format', 'test', 'e2e-status']) {
      const required = pipeline.jobs[job]
      expect(required.name ?? job).toBe(job)
      expect(required.if).toContain('always()')
      expect(required.steps?.filter((step) => step.env?.CHECK)).toHaveLength(1)
      for (const step of required.steps ?? []) {
        expect(step.if).toContain(
          step.env?.CHECK
            ? '!github.event.changes.base'
            : 'github.event.changes.base',
        )
      }
    }
  })

  it.for([
    ['success', 0],
    ['failure', 1],
    ['cancelled', 1],
    ['skipped', 1],
    ['legacy', 0],
    ['finishing', 0],
    ['retargeted', 1],
    ['newer failure', 1],
    ['changed during wait', 1],
    ['new run during wait', 1],
    ['retry during wait', 1],
    ['fork main', 0],
    ['fork old', 1],
    ['missing', 1],
  ] as const)(
    'checks the current PR result on metadata edits (%s)',
    ([result, expected]) => {
      const script = pipeline.jobs['e2e-status'].steps?.find(
        (step) => step.env?.CHECK,
      )?.run
      if (!script) throw new Error('Missing metadata check')
      const current = {
        id: 4,
        run_attempt: 1,
        display_title: 'E2E tests for 17',
        head_sha: 'abc',
        pull_requests: [{ number: 17, base: { ref: 'main' } }],
      }
      const pages = [
        {
          workflow_runs: [
            {
              ...current,
              id: 9,
              head_sha: result === 'newer failure' ? 'abc' : 'later',
            },
            { ...current, id: 6, display_title: 'E2E metadata for 17' },
            {
              ...current,
              id: 5,
              display_title: 'E2E tests for 29',
              pull_requests: [],
            },
          ],
        },
        {
          workflow_runs: [
            {
              ...current,
              display_title:
                result === 'legacy'
                  ? 'Original PR title'
                  : current.display_title,
              pull_requests: [
                {
                  number: 17,
                  base: { ref: result === 'retargeted' ? 'old' : 'main' },
                },
              ],
            },
          ],
        },
      ]
      const fork = result.startsWith('fork ')
      if (fork) pages[1].workflow_runs[0].pull_requests = []
      const conclusion = ['failure', 'cancelled', 'skipped'].includes(result)
        ? result
        : 'success'
      const latest = structuredClone(pages)
      if (result === 'new run during wait')
        latest[0].workflow_runs[0].head_sha = 'abc'
      if (result === 'retry during wait')
        latest[1].workflow_runs[0].run_attempt = 2
      const base = result === 'changed during wait' ? 'release' : 'main'
      const changes =
        result === 'fork old' ? 'changes for old' : 'changes for main'
      const command = `
      dir=$(mktemp -d)
      trap 'rm -rf "$dir"' EXIT
      gh() {
        case "$*" in
          */pulls/17*)
            if [[ -f "$dir/read" ]]; then echo '{"base":{"ref":"${base}"},"head":{"sha":"abc"}}'
            else echo '{"base":{"ref":"main"},"head":{"sha":"abc"}}'; fi ;;
          *workflows/*)
            if [[ -f "$dir/read" ]]; then echo '${JSON.stringify(latest)}'
            else echo '${JSON.stringify(pages)}'; fi ;;
          */runs/9*--jq*) echo completed ;;
          */runs/9/jobs*) echo '[{"jobs":[{"name":"e2e-status","conclusion":"failure"}]}]' ;;
          */runs/4*--jq*) touch "$dir/completed"; echo completed ;;
          */runs/4/jobs*)
            if [[ "${result}" == finishing && ! -f "$dir/completed" ]]; then echo '[{"jobs":[]}]'; return; fi
            touch "$dir/read"
            echo '[{"jobs":[{"name":"${changes}","conclusion":"success"},{"name":"test","conclusion":"success"}]},{"jobs":[{"name":"e2e-status","conclusion":"${conclusion}"}]}]' ;;
          *) exit 2 ;;
        esac
      }
      ${script}
    `
      const run = spawnSync('bash', ['-eo', 'pipefail', '-c', command], {
        env: {
          PATH: process.env.PATH,
          GITHUB_BASE_REF: 'main',
          PR: '17',
          SHA: 'abc',
          CHECK: result === 'missing' ? 'lint-and-format' : 'e2e-status',
        },
        timeout: 5000,
      })
      expect(run.status).toBe(expected)
    },
  )

  it.for([
    ['current', 'open', 'abc', 'main', 0],
    ['retargeted', 'open', 'abc', 'release', 1],
    ['closed', 'closed', 'abc', 'main', 1],
    ['superseded', 'open', 'def', 'main', 1],
    ['unavailable', '', '', 'main', 1],
  ] as const)(
    'checks the %s PR immediately before dispatch',
    ([, state, sha, ref, expected]) => {
      const steps = pipeline.jobs['wait-for-preview'].steps ?? []
      const dispatch = steps.findIndex(
        (step) => step.with?.['event-type'] === 'frontend-asset-build',
      )
      expect(dispatch).toBeGreaterThan(0)
      const check = steps.at(dispatch - 1)
      if (!check?.run) throw new Error('Missing PR check')
      const result = spawnSync(
        'bash',
        [
          '-eo',
          'pipefail',
          '-c',
          `
      gh() {
        [[ "$*" == "api repos/org/frontend/pulls/123" && -n "$RESPONSE" ]] || return 1
        echo "$RESPONSE"
      }
      ${check.run}
    `,
        ],
        {
          env: {
            PATH: process.env.PATH,
            GITHUB_REPOSITORY: 'org/frontend',
            NUMBER: '123',
            SHA: 'abc',
            RESPONSE: state
              ? JSON.stringify({ state, head: { sha }, base: { ref } })
              : '',
          },
        },
      )
      expect(result.status).toBe(expected)
    },
  )

  it('gates Cloud auth on trusted automatic provisioning and the exact PR head', () => {
    const preview = pipeline
    const condition = preview.jobs['wait-for-preview'].if
    expect(condition).toContain("needs.auth-scope.outputs.required == 'true'")
    expect(preview.jobs['wait-for-preview'].needs).toBe('auth-scope')
    expect(condition).toContain(
      'github.event.pull_request.head.repo.full_name == github.repository',
    )
    expect(condition).not.toContain('labels')
    const steps = preview.jobs['wait-for-preview'].steps ?? []
    expect(steps[0].with?.ref).toBe('${{ github.event.pull_request.base.sha }}')
    const buildIndex = steps.findIndex(
      (step) => step.with?.['event-type'] === 'frontend-asset-build',
    )
    expect(buildIndex).toBeGreaterThan(0)
    const build = steps[buildIndex]
    const beforeBuild = steps.slice(0, buildIndex)
    const rejection = beforeBuild.findIndex(
      (step) =>
        step.if ===
        "steps.gate.outputs.allowed != 'true' || steps.author.outputs.allowed != 'true'",
    )
    expect(rejection).toBeGreaterThan(0)
    expect(beforeBuild[rejection].run).toBe('exit 1')
    const gates = beforeBuild
      .slice(0, rejection)
      .filter((step) => step.uses === './.github/actions/preview-gate')
    expect(gates.map((step) => [step.id, step.with?.['sender-login']])).toEqual(
      [
        ['gate', '${{ github.event.sender.login }}'],
        ['author', '${{ github.event.pull_request.user.login }}'],
      ],
    )
    expect(build.with?.repository).toBe('Comfy-Org/cloud')
    expect(build.if).toBeUndefined()
    expect(preview.jobs['unified-auth'].steps?.[0].with?.ref).toBe(
      '${{ github.event.pull_request.base.sha }}',
    )
    expect(preview.jobs['unified-auth'].needs).toEqual([
      'wait-for-preview',
      'preflight',
    ])
  })

  it('runs auth after successful preflight even with skipped ancestors', () => {
    const preview = pipeline
    expect(preview.jobs['unified-auth'].if).toBe(
      "!cancelled() && needs.wait-for-preview.result == 'success' && needs.preflight.result == 'success'",
    )
    expect(preview.jobs['unified-auth'].steps?.at(-1)?.env).toMatchObject({
      SMOKE_UNIFIED_AUTH_TEST_EMAIL: '${{ vars.E2E_CLOUD_EMAIL }}',
      SMOKE_UNIFIED_AUTH_TEST_PASSWORD: '${{ secrets.E2E_CLOUD_PASSWORD }}',
    })
    expect(preview.jobs['unified-auth'].steps?.at(-1)?.env?.HEAD_SHA).toBe(
      '${{ github.event.pull_request.head.sha }}',
    )
    expect(pipeline.jobs['e2e-status'].needs).toEqual(
      expect.arrayContaining(['auth-scope', 'unified-auth']),
    )
  })

  it.for([
    ['PR succeeds', {}, 0],
    ['merge queue succeeds', { EVENT: 'merge_group' }, 0],
    ['lint fails', { LINT: 'failure' }, 1],
    ['fallow fails', { FALLOW: 'failure' }, 1],
    ['build fails', { BUILD: 'failure' }, 1],
    ['change detection fails', { CHANGES: 'failure' }, 1],
    ['lint is cancelled', { LINT: 'cancelled' }, 1],
    ['fallow is skipped', { FALLOW: 'skipped' }, 1],
    ['required build is skipped', { BUILD: 'skipped' }, 1],
    [
      'irrelevant build is skipped',
      { SHOULD_BUILD: 'false', BUILD: 'skipped' },
      0,
    ],
    ['build selection is missing', { SHOULD_BUILD: '', BUILD: 'skipped' }, 1],
    [
      'push keeps its independent lint workflow',
      { EVENT: 'push', LINT: 'skipped', FALLOW: 'skipped' },
      0,
    ],
    [
      'manual E2E remains standalone',
      { EVENT: 'workflow_dispatch', LINT: 'skipped', FALLOW: 'skipped' },
      0,
    ],
  ] satisfies [string, Record<string, string>, number][])(
    '%s',
    ([_name, overrides, expected]) => {
      expect(
        verdict('preflight', {
          EVENT: 'pull_request',
          CHANGES: 'success',
          SHOULD_BUILD: 'true',
          BUILD: 'success',
          LINT: 'success',
          FALLOW: 'success',
          ...overrides,
        }),
      ).toBe(expected)
    },
  )

  it.for([
    ['test', { PREFLIGHT: 'skipped', UNIT: 'skipped' }, 1],
    ['test', { PREFLIGHT: 'success', UNIT: 'success' }, 0],
    [
      'e2e-status',
      {
        PREFLIGHT: 'skipped',
        CHANGES: 'success',
        SHOULD_RUN: 'false',
        SHARDED: 'skipped',
        BROWSERS: 'skipped',
        VIDEO: 'skipped',
      },
      1,
    ],
    [
      'e2e-status',
      {
        PREFLIGHT: 'success',
        CHANGES: 'success',
        SHOULD_RUN: 'false',
        SHARDED: 'skipped',
        BROWSERS: 'skipped',
        VIDEO: 'skipped',
      },
      0,
    ],
  ] satisfies [string, Record<string, string>, number][])(
    '%s reports blocked versus intentionally skipped tests: %j',
    ([job, env, expected]) => {
      expect(verdict(job, env)).toBe(expected)
    },
  )

  it.for([
    ['CLOUD', 'success', 0],
    ['CLOUD', 'failure', 1],
    ['CLOUD', 'cancelled', 1],
    ['CLOUD', 'skipped', 1],
  ] satisfies [string, string, number][])(
    '%s ending with %s produces E2E exit status %s',
    ([job, status, expected]) => {
      expect(
        verdict('e2e-status', {
          PREFLIGHT: 'success',
          CHANGES: 'success',
          SHOULD_RUN: 'true',
          SHARDED: 'success',
          CLOUD: 'success',
          BROWSERS: 'success',
          VIDEO: 'skipped',
          [job]: status,
        }),
      ).toBe(expected)
    },
  )

  it.for(['e2e-status', 'deploy-and-comment'])(
    '%s does not wait for videos',
    (job) => {
      expect([pipeline.jobs[job].needs].flat()).not.toContain(
        'playwright-video-new-tests',
      )
    },
  )

  it.for([
    'unit',
    'ecosystem',
    'playwright-tests-chromium-sharded',
    'playwright-tests-cloud-sharded',
    'playwright-tests',
    'comment-on-pr-start',
  ])('%s overrides skipped ancestors only after preflight succeeds', (job) => {
    expect([pipeline.jobs[job].needs].flat()).toContain('preflight')
    expect(pipeline.jobs[job].if).toMatch(
      /^\$\{\{\s*!cancelled\(\)\s*&&\s*needs\.preflight\.result == 'success'\s*&&/,
    )
  })

  it.for(['lint-pr', 'lint-queue', 'fallow', 'unit', 'ecosystem'])(
    '%s is called in the same run without a duplicate candidate trigger',
    (job) => {
      const file = pipeline.jobs[job].uses
      expect(file).toBeDefined()
      const called = workflow((file ?? '').replace('./.github/workflows/', ''))
      expect(Object.keys(called.on)).toContain('workflow_call')
      expect(Object.keys(called.on)).not.toContain('pull_request')
      expect(Object.keys(called.on)).not.toContain('merge_group')
    },
  )
})

it.for([
  {
    name: 'skips documentation and graph repair code',
    files: [
      'README.md',
      'docs/setup.md',
      'src/platform/graphRepair/rerouteNodeRepair.ts',
    ],
    expected: false,
  },
  {
    name: 'skips graph repair styles',
    files: ['src/platform/graphRepair/chart.css'],
    expected: false,
  },
  {
    name: 'skips canvas sessions',
    files: ['src/components/graph/selectionGrid/useGapDragSession.ts'],
    expected: false,
  },
  {
    name: 'runs for mixed changes',
    files: ['README.md', 'src/platform/auth/stores/authStore.ts'],
    expected: true,
  },
  {
    name: 'skips authentication docs',
    files: ['docs/Auth.md'],
    expected: false,
  },
  {
    name: 'covers shared identity',
    files: ['packages/account-core/src/web/session.ts'],
    expected: true,
  },
  {
    name: 'covers shared fetch',
    files: ['packages/api-client/src/webSessionFetch.ts'],
    expected: true,
  },
  {
    name: 'covers API credential selection',
    files: ['packages/api-client/src/ComfyApi.ts'],
    expected: true,
  },
  {
    name: 'covers shared credential providers',
    files: ['packages/api-client/src/apiAuthProvider.ts'],
    expected: true,
  },
  {
    name: 'skips unrelated API types',
    files: ['packages/api-client/src/executionTypes.ts'],
    expected: false,
  },
  {
    name: 'skips unrelated workspace changes',
    files: ['src/platform/workspace/stores/deploymentPickStore.ts'],
    expected: false,
  },
  {
    name: 'skips unrelated Cloud extensions',
    files: ['src/extensions/core/cloudBadges.ts'],
    expected: false,
  },
  ...[
    'src/views/layouts/LayoutDefault.vue',
    'src/extensions/core/index.ts',
    'src/bootstrap.ts',
    'src/extensions/core/cloudRemoteConfig.ts',
    'src/platform/remoteConfig/refreshRemoteConfig.ts',
    'src/platform/remoteConfig/remoteConfigStore.ts',
    'src/platform/customNodes/customNodeScripts.ts',
    'src/platform/extensions/services/extensionLoader.ts',
    'src/platform/extensions/stores/extensionStore.ts',
    'src/platform/settings/constants/coreSettings.ts',
    'src/platform/settings/utils/extensionPath.ts',
    'src/platform/bootstrap/bootstrapStore.ts',
    'src/platform/localUsers/userStore.ts',
    'src/platform/workspace/stores/teamWorkspaceStore.ts',
    'src/platform/workspace/api/workspaceApiAuth.ts',
    'src/platform/workspace/api/workspaceApi.ts',
    'src/platform/remote/ingest/ingestApi.ts',
    'src/platform/remote/ingest/ingestApiUrl.ts',
    'src/platform/remote/ingest/webSessionAdapter.ts',
    'src/components/common/AppPasswordInput.vue',
    'packages/design-system/src/components/input/PasswordInput.vue',
    'packages/design-system/src/components/input/Input.vue',
    'packages/design-system/src/components/input-group/InputGroupInput.vue',
    'src/components/TopbarActions.vue',
    'src/components/TopMenuSection.vue',
    'src/components/sidebar/SideToolbar.vue',
    'src/platform/account/components/CurrentUserButton.vue',
    'src/platform/account/components/CurrentUserPopoverLegacy.vue',
    'src/platform/account/components/CurrentUserPopoverWorkspace.vue',
    'src/platform/account/components/ProfileMenuWorkspace.vue',
  ].map((file) => ({
    name: `covers ${basename(file)}`,
    files: [file],
    expected: true,
  })),
  { name: 'covers Cloud routing', files: ['src/router.ts'], expected: true },
  {
    name: 'covers preview runner',
    files: ['.github/scripts/preview-auth.mts'],
    expected: true,
  },
  { name: 'skips empty diff', files: [], expected: false },
])('preview auth $name', ({ files, expected }) => {
  const run = spawnSync('bash', ['.github/scripts/preview-auth-scope.sh'], {
    input: files.map((file) => file + '\0').join(''),
    encoding: 'utf8',
  })
  expect(run.status).toBe(0)
  expect(run.stdout.trim()).toBe(String(expected))
})
it.for([
  ['success', 'true', 'success', 0],
  ['success', 'false', 'skipped', 0],
  ['failure', 'false', 'skipped', 1],
  ['success', 'true', 'skipped', 1],
  ['success', 'true', 'failure', 1],
  ['success', 'true', 'cancelled', 1],
  ['success', '', 'skipped', 1],
] satisfies [string, string, string, number][])(
  'auth scope %s required %s journey %s',
  ([SCOPE, REQUIRED, AUTH, expected]) => {
    expect(
      verdict('e2e-status', { SCOPE, REQUIRED, AUTH }, 'auth-verdict'),
    ).toBe(expected)
  },
)

it.for([
  ['current revision', {}, 0],
  [
    'preview digest',
    { VERSION: '1510e270edb6a8b6ae6b2562312ab152685fefbe' },
    0,
  ],
  ['stale revision', { VERSION: 'b'.repeat(40) }, 1],
  ['missing session probe', { PROBE: 'false' }, 1],
  ['previous attempt', { AUTH_REQUEST: '42-3' }, 1],
  ['previous run', { AUTH_REQUEST: '43-2' }, 1],
  ['other sender', { STATUS_SENDER: 'other' }, 1],
  ['other PR', { NUMBER: '18' }, 1],
  ['other revision', { SHA: 'def', VERSION: 'def' }, 1],
  ['pending deployment', { STATE: 'pending' }, 1],
] satisfies [string, Record<string, string>, number][])(
  'preview readiness for %s',
  ([, overrides, expected]) => {
    const command = pipeline.jobs['wait-for-preview'].steps?.at(-1)?.run
    expect(command).toBeDefined()
    const run = spawnSync(
      'bash',
      [
        '-eo',
        'pipefail',
        '-c',
        `
    gh() {
      [[ "$*" == */commits/${'a'.repeat(40)}/statuses* ]] || return 1
      echo '[[{"state":"'"$STATE"'","context":"preview/cloud","creator":{"login":"cloud[bot]"},"target_url":"https://fe-pr-123.testenvs.comfy.org","description":"Deployed PR 123 for request 42-2"}]]'
    }
    curl() {
      if [[ "$*" == *api/features ]]; then
        echo '{"web_session_probe":'"$PROBE"'}'
      else
        echo "X-Frontend-Version: $VERSION"
      fi
    }
    sleep() { exit 1; }
    ${command}
  `,
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          NUMBER: '123',
          SHA: 'a'.repeat(40),
          VERSION: 'a'.repeat(40),
          PROBE: 'true',
          AUTH_REQUEST: '42-2',
          STATUS_SENDER: 'cloud[bot]',
          STATE: 'success',
          ...overrides,
        },
      },
    )
    expect(run.status).toBe(expected)
  },
)

it.for([
  [
    'version bump',
    'package.json',
    '"version": "1"\n"firebase": "catalog:"',
    '"version": "2"\n"firebase": "catalog:"',
    false,
  ],
  ['Firebase catalog', 'pnpm-workspace.yaml', '', 'firebase: ^11.6.1', true],
  ['unrelated lock change', 'pnpm-lock.yaml', '', 'prettier@4.0.0:', false],
  [
    'removed auth dependency',
    'package.json',
    '"@comfyorg/account-core": "1.0"',
    '',
    true,
  ],
] as const)(
  'checks auth dependencies for %s',
  ([, file, before, after, required]) => {
    const cwd = mkdtempSync(join(tmpdir(), 'preview-auth-'))
    const env = {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    }
    const git = (...args: string[]) => execFileSync('git', args, { cwd, env })
    try {
      git('init', '-q')
      git('config', 'user.name', 'CI')
      git('config', 'user.email', 'ci@example.com')
      for (const contents of [before, after]) {
        writeFileSync(join(cwd, file), contents)
        git('add', file)
        git('commit', '-qm', 'update fixture')
      }
      const result = execFileSync(
        'bash',
        [
          join(process.cwd(), '.github/scripts/preview-auth-scope.sh'),
          'HEAD^1',
          'HEAD',
        ],
        {
          cwd,
          env,
          input: git(
            'diff',
            '--no-renames',
            '--name-only',
            '-z',
            'HEAD^1',
            'HEAD',
          ),
          encoding: 'utf8',
        },
      )
      expect(result.trim()).toBe(String(required))
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  },
)
