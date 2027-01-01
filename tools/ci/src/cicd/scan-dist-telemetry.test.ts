import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

import { scanDistDirectory } from './scan-dist-telemetry'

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
  it.for(['Tr1psYFt', 'SyFt-abc', 'abc-SyFt'])(
    'passes on a clean OSS build with chunk hash %s',
    (hash) => {
      const dir = makeDistFixture({
        'index.html': '<!doctype html><html><title>ComfyUI</title></html>',
        'assets/app-123.js': `import "./nodeReplacementStore-${hash}.js";`,
        [`assets/nodeReplacementStore-${hash}.js`]: 'export const ok = true;',
        'assets/inter.woff2': 'font-bytes',
      })

      expect(scanDistDirectory(dir)).toEqual([])
    },
  )

  it.for([
    {
      checkId: 'fonts',
      file: 'assets/ABCROM-Regular.woff2',
      content: 'binary',
    },
    {
      checkId: 'fonts',
      file: 'assets/PPFormula-Medium.otf',
      content: 'binary',
    },
    {
      checkId: 'gtm',
      file: 'index.html',
      content:
        '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-1"></script>',
    },
    {
      checkId: 'mixpanel',
      file: 'assets/chunk.js',
      content: 'import("mixpanel-browser"); mixpanel.init("tok");',
    },
    {
      checkId: 'posthog',
      file: 'assets/chunk.js',
      content: `posthog.capture("ev");`,
    },
    {
      checkId: 'posthog',
      file: 'assets/posthog-sdk.js',
      content: 'const sdk = "posthog-js";',
    },
    {
      checkId: 'posthog',
      file: 'assets/entry.mjs',
      content: 'posthog.init("key");',
    },
    {
      checkId: 'datadog',
      file: 'assets/chunk.js',
      content: 'const app = "@datadog/browser-rum";',
    },
    {
      checkId: 'customerio',
      file: 'assets/chunk.js',
      content: 'const p = "CustomerIoTelemetryProvider";',
    },
    {
      checkId: 'syft',
      file: 'assets/chunk.js',
      content: 'fetch("https://sy-d.io/collect");',
    },
    ...[
      'window.syft.track("event");',
      'window.syftc = { sourceId: "source" };',
      'const config = { syftdata_source_id: "source" };',
      'class SyftTelemetryProvider {}',
      'const sdk = "https://cdn.sy-d.io/syftnext/syft.umd.js";',
      'import "./nodeReplacementStore-Tr1psYFt.js"; window.syft.page();',
    ].map((content) => ({
      checkId: 'syft',
      file: 'assets/chunk.js',
      content,
    })),
    {
      checkId: 'turnstile',
      file: 'assets/chunk.js',
      content: 'const key = "0x4AAAAAADnYZPVOpFCL_zeo";',
    },
  ])(
    'flags $checkId violation in $file: $content',
    ({ checkId, file, content }) => {
      const dir = makeDistFixture({
        'index.html':
          '<!doctype html><script type="module" src="/assets/entry.mjs"></script>',
        'assets/app.js': 'console.info("clean");',
        [file]: content,
      })

      const matches = scanDistDirectory(dir, [checkId])
      expect(matches.length).toBeGreaterThan(0)
      expect(matches[0]).toMatchObject({ checkId, file })
    },
  )

  it('fails closed on missing or empty dist directories and unknown checks', () => {
    expect(() => scanDistDirectory('/nonexistent-dist-dir')).toThrow(
      /does not exist/,
    )

    const empty = makeDistFixture({})
    expect(() => scanDistDirectory(empty)).toThrow(/empty/)

    const clean = makeDistFixture({ 'index.html': '<html></html>' })
    expect(() => scanDistDirectory(clean, ['unknown-check'])).toThrow(
      /Unknown dist check/,
    )
  })
})

describe('scan-dist-telemetry CLI', () => {
  it.for([
    { label: 'a clean build', leak: '', status: 0 },
    { label: 'a leaking build', leak: 'posthog.capture("ev");', status: 1 },
  ])('exits $status on $label', ({ leak, status }) => {
    const dir = makeDistFixture({
      'index.html': '<!doctype html><html></html>',
      'assets/app.js': `console.info("clean");${leak}`,
    })

    const result = spawnSync(
      'pnpm',
      [
        'exec',
        'tsx',
        'tools/ci/src/cicd/scan-dist-telemetry.ts',
        dir,
        '--check=posthog',
      ],
      { encoding: 'utf8' },
    )

    expect(result.status).toBe(status)
  })
})
