import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { isSeq, parseDocument } from 'yaml'
import { z } from 'zod'

const SCRIPT = path.join(import.meta.dirname, 'verify-pypi-wheel.py')
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MIB = 1024 * 1024
const WHEEL_NAME = 'comfyui_frontend_package-1.62.3-py3-none-any.whl'

let cachedPython: string | undefined

function python3(): string {
  if (cachedPython) return cachedPython
  for (const candidate of ['python3', 'python']) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' })
    if (
      probe.status === 0 &&
      `${probe.stdout}${probe.stderr}`.startsWith('Python 3.')
    ) {
      cachedPython = candidate
      return candidate
    }
  }
  throw new Error('Python 3 is required to run verify-pypi-wheel tests')
}

function ownedTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

interface WheelEntry {
  name: string
  content?: string
  storedBytes?: number
}

const DEFAULT_ENTRIES: WheelEntry[] = [
  { name: 'comfyui_frontend_package/static/index.html', content: '<html>' },
  {
    name: 'comfyui_frontend_package/static/assets/index-abc123.js',
    content: 'console.log(1)',
  },
  {
    name: 'comfyui_frontend_package-1.62.3.dist-info/METADATA',
    content: 'Metadata-Version: 2.1\nName: comfyui-frontend-package\n',
  },
]

function writeWheel(
  dir: string,
  filename = WHEEL_NAME,
  entries: WheelEntry[] = DEFAULT_ENTRIES,
): string {
  const wheelPath = path.join(dir, filename)
  const py = `
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    for entry in json.loads(sys.argv[2]):
        if "storedBytes" in entry:
            zf.writestr(entry["name"], b"\\0" * entry["storedBytes"], compress_type=zipfile.ZIP_STORED)
        else:
            zf.writestr(entry["name"], entry.get("content", ""), compress_type=zipfile.ZIP_DEFLATED)
`
  const result = spawnSync(
    python3(),
    ['-c', py, wheelPath, JSON.stringify(entries)],
    { encoding: 'utf8' },
  )
  if (result.status !== 0) {
    throw new Error(`Failed to write fixture wheel: ${result.stderr}`)
  }
  return wheelPath
}

function runVerify(args: string[]) {
  return spawnSync(python3(), [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}

const StepSchema = z.object({
  name: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
})

function loadJobSteps(workflowRelPath: string, jobName: string) {
  const doc = parseDocument(
    readFileSync(path.join(REPO_ROOT, workflowRelPath), 'utf8'),
  )
  const steps = doc.getIn(['jobs', jobName, 'steps'])
  if (!isSeq(steps)) {
    throw new Error(
      `Expected steps sequence in ${workflowRelPath} job ${jobName}`,
    )
  }
  return z.array(StepSchema).parse(steps.toJSON())
}

describe('verify-pypi-wheel.py', () => {
  it('passes on a clean fixture wheel with no sourcemaps', () => {
    const dist = ownedTempDir('pypi-wheel-clean-')
    writeWheel(dist)

    const result = runVerify([dist])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('0 *.map files')
    expect(result.stderr).toBe('')
  })

  it('enforces the exact --max-bytes boundary', () => {
    const dist = ownedTempDir('pypi-wheel-boundary-')
    const exactBytes = statSync(writeWheel(dist)).size

    expect(runVerify([dist, '--max-bytes', String(exactBytes)]).status).toBe(0)

    const over = runVerify([dist, '--max-bytes', String(exactBytes - 1)])
    expect(over.status).toBe(1)
    expect(over.stderr).toContain('exceeding')
  })

  it('applies no size limit unless --max-bytes is given', () => {
    const dist = ownedTempDir('pypi-wheel-unlimited-')
    writeWheel(dist, WHEEL_NAME, [
      ...DEFAULT_ENTRIES,
      {
        name: 'comfyui_frontend_package/static/assets/big.bin',
        storedBytes: 20 * MIB + 1,
      },
    ])

    expect(runVerify([dist]).status).toBe(0)
  })

  it.for([
    'comfyui_frontend_package/static/assets/index-abc123.js.map',
    'comfyui_frontend_package/static/assets/INDEX-ABC123.JS.MAP',
  ])('fails when the wheel contains %s', (mapEntry) => {
    const dist = ownedTempDir('pypi-wheel-map-')
    writeWheel(dist, WHEEL_NAME, [
      ...DEFAULT_ENTRIES,
      { name: mapEntry, content: '{"version":3}' },
    ])

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('*.map file(s)')
    expect(result.stderr).toContain(mapEntry)
  })

  it.for([
    {
      caseName: 'a .tar.gz sdist alongside the wheel',
      setup: (dist: string) => {
        writeWheel(dist)
        writeFileSync(
          path.join(dist, 'comfyui_frontend_package-1.62.3.tar.gz'),
          'sdist',
        )
      },
      expectedError: 'comfyui_frontend_package-1.62.3.tar.gz',
    },
    {
      caseName: 'only a .tar.gz sdist',
      setup: (dist: string) => {
        writeFileSync(
          path.join(dist, 'comfyui_frontend_package-1.62.3.tar.gz'),
          'sdist',
        )
      },
      expectedError: 'Expected exactly 1 .whl artifact',
    },
    {
      caseName: 'an unexpected extra file alongside the wheel',
      setup: (dist: string) => {
        writeWheel(dist)
        writeFileSync(path.join(dist, 'README.txt'), 'unexpected')
      },
      expectedError: 'README.txt',
    },
    {
      caseName: 'zero wheels in an empty dist dir',
      setup: () => {},
      expectedError: 'found 0',
    },
    {
      caseName: 'multiple wheels in dist dir',
      setup: (dist: string) => {
        writeWheel(dist, WHEEL_NAME)
        writeWheel(dist, 'comfyui_frontend_package-1.62.4-py3-none-any.whl')
      },
      expectedError: 'found 2',
    },
    {
      caseName: 'a corrupt wheel archive',
      setup: (dist: string) => {
        writeFileSync(path.join(dist, WHEEL_NAME), 'not a zip archive')
      },
      expectedError: 'Invalid wheel archive',
    },
    {
      caseName: 'a wheel whose entry payload fails its CRC',
      setup: (dist: string) => {
        const wheelPath = writeWheel(dist, WHEEL_NAME, [
          {
            name: 'comfyui_frontend_package/static/index.html',
            storedBytes: 64,
          },
        ])
        const bytes = readFileSync(wheelPath)
        bytes[bytes.indexOf(Buffer.alloc(64))] = 1
        writeFileSync(wheelPath, bytes)
      },
      expectedError:
        'has a corrupt entry: comfyui_frontend_package/static/index.html',
    },
    {
      caseName: 'an empty zip wheel archive',
      setup: (dist: string) => {
        writeWheel(dist, WHEEL_NAME, [])
      },
      expectedError: 'missing comfyui_frontend_package/static/index.html',
    },
    {
      caseName: 'a wheel without the frontend index.html',
      setup: (dist: string) => {
        writeWheel(dist, WHEEL_NAME, DEFAULT_ENTRIES.slice(1))
      },
      expectedError: 'missing comfyui_frontend_package/static/index.html',
    },
  ])('fails on $caseName', ({ setup, expectedError }) => {
    const dist = ownedTempDir('pypi-wheel-layout-')
    setup(dist)

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(expectedError)
  })

  it('fails when dist directory does not exist', () => {
    const missing = path.join(ownedTempDir('pypi-wheel-missing-'), 'nope')
    const result = runVerify([missing])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('does not exist')
  })

  it.for(['lots', '-1', '0'])(
    'rejects invalid --max-bytes value %j',
    (badLimit) => {
      const dist = ownedTempDir('pypi-wheel-bad-arg-')
      const result = runVerify([dist, '--max-bytes', badLimit])
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('must be a positive integer')
    },
  )
})

describe('PyPI publish workflows', () => {
  it.for([
    {
      workflow: '.github/workflows/release-weekly-comfyui.yaml',
      buildJob: 'publish-pypi',
      publishJob: 'publish-pypi',
    },
    {
      workflow: '.github/workflows/release-pypi-dev.yaml',
      buildJob: 'build',
      publishJob: 'publish_pypi',
    },
  ])(
    '$workflow builds without sourcemaps and verifies the wheel before publishing',
    ({ workflow, buildJob, publishJob }) => {
      const buildProject = loadJobSteps(workflow, buildJob).find(
        (step) => step.name === 'Build project',
      )
      expect(buildProject?.env?.GENERATE_SOURCEMAP).toBe('false')

      const publishStepNames = loadJobSteps(workflow, publishJob)
        .map((step) => step.name)
        .filter((name) =>
          [
            'Build pypi package',
            'Verify pypi package',
            'Publish pypi package',
          ].includes(name ?? ''),
        )
      expect(publishStepNames).toEqual([
        'Build pypi package',
        'Verify pypi package',
        'Publish pypi package',
      ])
    },
  )
})
