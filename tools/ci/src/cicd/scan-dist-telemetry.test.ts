import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'

import { DIST_CHECKS, scanDistDirectory } from './scan-dist-telemetry'

function makeDistFixture(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-dist-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  for (const [relPath, contents] of Object.entries(files)) {
    const fullPath = join(dir, relPath)
    mkdirSync(join(fullPath, '..'), { recursive: true })
    writeFileSync(fullPath, contents)
  }
  return dir
}

describe('scanDistDirectory', () => {
  it('passes on a clean OSS build directory', () => {
    const dir = makeDistFixture({
      'index.html': '<!doctype html><html><title>ComfyUI</title></html>',
      'assets/app-123.js': 'export const ok = true;',
      'assets/inter.woff2': 'font-bytes'
    })

    expect(scanDistDirectory(dir)).toEqual([])
  })

  it.for([
    {
      checkId: 'fonts',
      file: 'assets/ABCROM-Regular.woff2',
      content: 'binary'
    },
    {
      checkId: 'fonts',
      file: 'assets/PPFormula-Medium.otf',
      content: 'binary'
    },
    {
      checkId: 'gtm',
      file: 'index.html',
      content:
        '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-1"></script>'
    },
    {
      checkId: 'mixpanel',
      file: 'assets/chunk.js',
      content: 'import("mixpanel-browser"); mixpanel.init("tok");'
    },
    {
      checkId: 'posthog',
      file: 'assets/chunk.js',
      content: `const sdk = "posthog-js"; posthog.capture("ev");`
    },
    {
      checkId: 'datadog',
      file: 'assets/chunk.js',
      content: 'const app = "@datadog/browser-rum";'
    },
    {
      checkId: 'customerio',
      file: 'assets/chunk.js',
      content: 'const p = "CustomerIoTelemetryProvider";'
    },
    {
      checkId: 'syft',
      file: 'assets/chunk.js',
      content: 'fetch("https://sy-d.io/collect");'
    },
    {
      checkId: 'turnstile',
      file: 'assets/chunk.js',
      content: 'const key = "0x4AAAAAADnYZPVOpFCL_zeo";'
    }
  ])('flags $checkId violation in $file', ({ checkId, file, content }) => {
    const dir = makeDistFixture({
      'index.html': '<!doctype html><html></html>',
      'assets/app.js': 'console.info("clean");',
      [file]: content
    })

    const matches = scanDistDirectory(dir, [checkId])
    expect(matches.length).toBeGreaterThan(0)
    expect(matches[0]).toMatchObject({ checkId, file })
  })

  it('fails closed on missing or empty dist directories and unknown checks', () => {
    expect(() => scanDistDirectory('/nonexistent-dist-dir')).toThrow(
      /does not exist/
    )

    const empty = makeDistFixture({})
    expect(() => scanDistDirectory(empty)).toThrow(/empty/)

    const clean = makeDistFixture({ 'index.html': '<html></html>' })
    expect(() => scanDistDirectory(clean, ['unknown-check'])).toThrow(
      /Unknown dist check/
    )
    expect(DIST_CHECKS).toHaveLength(8)
  })
})

describe('ci-dist-inspection.yaml contract', () => {
  interface WorkflowStep {
    name?: string
    if?: string
    run?: string
    parallel?: WorkflowStep[]
  }
  interface Workflow {
    on: Record<string, unknown>
    jobs: {
      inspect: {
        steps: WorkflowStep[]
      }
    }
  }

  const workflow = parse(
    readFileSync('.github/workflows/ci-dist-inspection.yaml', 'utf8')
  ) as Workflow

  it('triggers on pull_request, push to main, and workflow_dispatch', () => {
    expect(Object.keys(workflow.on)).toEqual(
      expect.arrayContaining(['pull_request', 'push', 'workflow_dispatch'])
    )
    expect((workflow.on.push as { branches?: string[] }).branches).toContain(
      'main'
    )
  })

  it('runs all 7 telemetry/Turnstile scans unconditionally across events', () => {
    const parallelStep = workflow.jobs.inspect.steps.find((step) =>
      Array.isArray(step.parallel)
    )
    expect(parallelStep).toBeDefined()
    const scanSteps = (parallelStep?.parallel ?? []).filter((step) =>
      step.name?.startsWith('Scan dist for ')
    )
    expect(scanSteps).toHaveLength(7)
    for (const step of scanSteps) {
      expect(step.if).toBeUndefined()
      expect(step.run).toContain('scan-dist-telemetry.ts')
    }
  })

  it('covers minified production and desktop builds without breaking size collection', () => {
    const parallelSteps =
      workflow.jobs.inspect.steps.find((step) => Array.isArray(step.parallel))
        ?.parallel ?? []
    const prodStep = parallelSteps.find((step) =>
      step.name?.includes('minified production and desktop')
    )
    expect(prodStep).toBeDefined()
    expect(prodStep?.run).toContain('ENABLE_MINIFY=true')
    expect(prodStep?.run).toContain('USE_PROD_CONFIG=true')
    expect(prodStep?.run).toContain('desktop')
    expect(prodStep?.run).toContain('scan-dist-telemetry.ts')

    const sizeStep = parallelSteps.find(
      (step) => step.name === 'Collect size data'
    )
    expect(sizeStep?.run).toBe('pnpm size:collect')
  })
})
