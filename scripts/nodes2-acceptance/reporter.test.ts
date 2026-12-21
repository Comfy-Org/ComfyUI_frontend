import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'

import type { LayoutData } from '../../browser_tests/reporters/nodes2Acceptance/layout'
import {
  surveyed,
  widget,
} from '../../browser_tests/reporters/nodes2Acceptance/layoutTestData'
import { writeReportFile } from '../../browser_tests/reporters/nodes2Acceptance/reportFiles'

const root = path.resolve(import.meta.dirname, '../..')

function runReporter(
  spec: string,
  env: Record<string, string>,
  layout: LayoutData[] = [],
) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'acceptance-reporter-'),
  )
  onTestFinished(() => fs.rmSync(directory, { recursive: true, force: true }))
  const output = path.join(directory, 'external-output')
  fs.symlinkSync(
    path.join(root, 'node_modules'),
    path.join(directory, 'node_modules'),
  )
  fs.writeFileSync(path.join(directory, 'package.json'), '{"type":"module"}')
  fs.writeFileSync(
    path.join(directory, 'playwright.config.ts'),
    `export default {
      testDir: '.', retries: 1, workers: 1,
      tsconfig: ${JSON.stringify(path.join(root, 'browser_tests/tsconfig.json'))},
      reporter: [[${JSON.stringify(path.join(root, 'browser_tests/reporters/nodes2AcceptanceReporter.ts'))}]],
      projects: [{ name: 'nodes2-acceptance' }]
    }`,
  )
  fs.writeFileSync(path.join(directory, 'acceptance.spec.ts'), spec)
  fs.mkdirSync(path.join(output, 'layout', 'data'), { recursive: true })
  for (const data of layout)
    fs.writeFileSync(
      path.join(output, 'layout', 'data', `${data.pack}.json`),
      JSON.stringify(data),
    )
  const result = spawnSync(
    path.join(root, 'node_modules/.bin/playwright'),
    ['test', '--config', path.join(directory, 'playwright.config.ts')],
    {
      cwd: directory,
      encoding: 'utf8',
      timeout: 20_000,
      env: {
        ...process.env,
        NODES2_ACCEPTANCE_RUN: 'retry',
        NODES2_ACCEPTANCE_REPORT_DIR: output,
        NODES2_ACCEPTANCE_BUILD: 'abc',
        ...env,
      },
    },
  )
  return {
    status: result.status,
    read: (file: string) => fs.readFileSync(path.join(output, file), 'utf8'),
  }
}

it('keeps published evidence intact when a replacement write fails', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-write-'))
  onTestFinished(() => fs.rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'published.json')
  fs.writeFileSync(file, 'previous evidence')
  vi.spyOn(fs, 'writeFileSync').mockImplementationOnce((target) => {
    fs.appendFileSync(target, 'partial evidence')
    throw new Error('disk full')
  })
  expect(() => writeReportFile(file, 'replacement')).toThrow('disk full')
  expect(fs.readFileSync(file, 'utf8')).toBe('previous evidence')
  expect(fs.readdirSync(directory)).toEqual(['published.json'])
})

it.for(['failed', 'timedOut'] as const)(
  'retains a %s attempt when its retry passes',
  { timeout: 30_000 },
  (status) => {
    const run = runReporter(
      `import { test, expect } from '@playwright/test'
      test.describe('Node input acceptance: classic', () => {
        test('widget rows are 20 px tall', () => {})
      })
      test.describe('Node input acceptance: Nodes 2.0', { tag: '@vue-nodes' }, () => {
        test('widget rows are 20 px tall', async ({}, info) => {
          if (info.retry === 0) {
            if (${JSON.stringify(status)} === 'timedOut') {
              test.setTimeout(100)
              await new Promise(() => {})
            }
            expect(24).toBe(20)
          }
        })
      })`,
      {
        NODES2_ACCEPTANCE_COMPAT_PACK: '',
        NODES2_ACCEPTANCE_UPSTREAM_PATCHES: '/patches',
      },
    )
    expect(run.status).toBe(0)
    const data = z
      .object({
        mode: z.string(),
        tests: z.array(z.object({ status: z.string() })),
      })
      .parse(JSON.parse(run.read('data/nodes2-acceptance.json')))
    expect(data.mode).toBe('Run B')
    expect(data.tests.map((test) => test.status)).toEqual([
      'passed',
      status,
      'passed',
    ])
    expect(run.read('report.html')).toContain(
      `inconsistent across repeated runs (${status}, passed)`,
    )
    expect(run.read('report.html')).toContain(
      'Frontend abc (Run B: upstream patches applied) · generated',
    )
    const index = run.read('index.html')
    expect(index).toContain('href="./report.html"')
    expect(index).toContain('abc (Run B: upstream patches applied)')
    expect(run.read('acceptance.html')).toContain(
      'abc (Run B: upstream patches applied)',
    )
  },
)

it.for([
  {
    label: 'Run A',
    survey: 'Run A',
    run: 'plain',
    compatPack: '',
    other: 'plain',
    fresh: false,
  },
  {
    label: 'plain',
    survey: 'plain',
    run: 'plain',
    compatPack: '',
    other: 'Run A',
    fresh: true,
  },
  {
    label: 'no mode',
    survey: undefined,
    run: 'Run A',
    compatPack: '/compat',
    other: 'plain',
    fresh: false,
  },
  {
    label: 'no mode',
    survey: undefined,
    run: 'plain',
    compatPack: '',
    other: 'Run A',
    fresh: true,
  },
] as const)(
  "triages a pack's stand-ins under the mode its survey ran in: surveyed in $label, run is $run",
  { timeout: 30_000 },
  ({ survey, compatPack, other, fresh }) => {
    const layout = (pack: string, data: Partial<LayoutData>): LayoutData => ({
      pack,
      commit: 'abc',
      finishedAt: '2026-12-18T00:00:00Z',
      nodes: [],
      ...data,
    })
    const run = runReporter(
      `import { test } from '@playwright/test'
      test('a run', () => {})`,
      {
        NODES2_ACCEPTANCE_COMPAT_PACK: compatPack,
        NODES2_ACCEPTANCE_UPSTREAM_PATCHES: '',
      },
      [
        layout('a-pack-read-first', { mode: other }),
        layout('comfyui-mixlab-nodes', {
          mode: survey,
          nodes: [
            {
              ...surveyed({}, { widgets: [widget({ visible: false })] }),
              type: 'SvgImage',
              nodes2Type: 'SvgImage (Compat)',
            },
          ],
        }),
        layout('z-pack-read-last', { mode: other }),
      ],
    )

    expect(run.status).toBe(0)
    expect(run.read('acceptance.html').includes('New difference')).toBe(fresh)
    expect(run.read('layout.html').includes('New, needs triage')).toBe(fresh)
  },
)
