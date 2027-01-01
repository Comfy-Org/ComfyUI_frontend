import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { playwrightFilter } from './changed-tests'

const REPEATS = 5

function pnpmExec(cwd: string, args: string[]) {
  const { status, error } = spawnSync('pnpm', ['exec', ...args], {
    cwd,
    stdio: 'inherit',
  })
  if (error) throw error
  if (status !== 0) process.exit(status ?? 1)
}

function vitestRoot(path: string): string {
  const directory = dirname(path)
  if (directory === '.' || existsSync(join(directory, 'vitest.config.ts')))
    return directory
  return vitestRoot(directory)
}

function warnAboutUnrunFiles(targets: string[], resultsPath: string) {
  const report: {
    testResults: { name: string; assertionResults: { status: string }[] }[]
  } = JSON.parse(readFileSync(resultsPath, 'utf8'))
  const ran = new Set(
    report.testResults
      .filter(({ assertionResults }) =>
        assertionResults.some(({ status }) =>
          ['passed', 'failed'].includes(status),
        ),
      )
      .map(({ name }) => resolve(name)),
  )
  for (const target of targets) {
    if (!ran.has(resolve(target.replace(/:\d+$/, ''))))
      process.stdout.write(
        `::warning::No test ran for ${target}: skipped, or outside every Vitest project\n`,
      )
  }
}

function repeatVitest(targets: string[]) {
  const resultsPath = join(
    mkdtempSync(join(tmpdir(), 'changed-tests-')),
    'results.json',
  )
  const roots = new Map<string, string[]>()
  for (const target of targets) {
    const root = vitestRoot(target)
    roots.set(root, [...(roots.get(root) ?? []), target])
  }
  for (let iteration = 1; iteration <= REPEATS; iteration++) {
    for (const [root, rootTargets] of roots) {
      process.stdout.write(
        `::group::Vitest ${root} iteration ${iteration}/${REPEATS}\n`,
      )
      pnpmExec(root, [
        'vitest',
        'run',
        '--retry=0',
        '--passWithNoTests',
        '--reporter=default',
        '--reporter=github-actions',
        '--reporter=json',
        `--reporter=${resolve(import.meta.dirname, 'fail-on-flaky-reporter.ts')}`,
        `--outputFile.json=${resultsPath}`,
        ...rootTargets.map((target) => resolve(target)),
      ])
      process.stdout.write('::endgroup::\n')
      if (iteration === 1) warnAboutUnrunFiles(rootTargets, resultsPath)
    }
  }
}

function repeatPlaywright({
  variant,
  projects,
  targets,
}: {
  variant: string
  projects: string[]
  targets: string[]
}) {
  const root = variant === 'billing-web' ? 'apps/billing-web' : '.'
  pnpmExec(root, [
    'playwright',
    'test',
    `--repeat-each=${REPEATS}`,
    '--retries=0',
    '--fail-on-flaky-tests',
    ...projects.map((project) => `--project=${project}`),
    ...targets.map((target) => playwrightFilter(process.cwd(), target)),
  ])
}

const [runner] = process.argv.slice(2)
const plan = JSON.parse(process.env.PLAN ?? 'null')
if (!plan) throw new Error('PLAN is not set')
if (runner === 'vitest') repeatVitest(plan)
else repeatPlaywright(plan)
