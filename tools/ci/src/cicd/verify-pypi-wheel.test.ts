import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

const SCRIPT = path.join(import.meta.dirname, 'verify-pypi-wheel.py')
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MIB = 1024 * 1024

function resolvePython(): string {
  for (const candidate of ['python3', 'python']) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' })
    if (
      probe.status === 0 &&
      `${probe.stdout}${probe.stderr}`.startsWith('Python 3.')
    ) {
      return candidate
    }
  }
  throw new Error('Python 3 is required to run verify-pypi-wheel tests')
}

const PYTHON = resolvePython()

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

function writeWheel(
  dir: string,
  filename: string,
  entries: WheelEntry[] = [
    { name: 'comfyui_frontend_package/static/index.html', content: '<html>' },
    {
      name: 'comfyui_frontend_package/static/assets/index-abc123.js',
      content: 'console.log(1)'
    },
    {
      name: 'comfyui_frontend_package/static/assets/index-abc123.css',
      content: 'body{}'
    },
    {
      name: 'comfyui_frontend_package-1.62.3.dist-info/METADATA',
      content: 'Metadata-Version: 2.1\nName: comfyui-frontend-package\n'
    }
  ]
): string {
  const wheelPath = path.join(dir, filename)
  const py = `
import json, sys, zipfile
wheel_path = sys.argv[1]
entries = json.loads(sys.argv[2])
with zipfile.ZipFile(wheel_path, "w") as zf:
    for entry in entries:
        if "storedBytes" in entry:
            zf.writestr(entry["name"], b"\\0" * entry["storedBytes"], compress_type=zipfile.ZIP_STORED)
        else:
            zf.writestr(entry["name"], entry.get("content", ""), compress_type=zipfile.ZIP_DEFLATED)
`
  const result = spawnSync(
    PYTHON,
    ['-c', py, wheelPath, JSON.stringify(entries)],
    { encoding: 'utf8' }
  )
  if (result.status !== 0) {
    throw new Error(`Failed to write fixture wheel: ${result.stderr}`)
  }
  return wheelPath
}

function runVerify(
  args: string[],
  scriptPath = SCRIPT,
  cwd = REPO_ROOT
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(PYTHON, [scriptPath, ...args], {
    cwd,
    encoding: 'utf8'
  })
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr
  }
}

const WorkflowSchema = z.object({
  jobs: z.record(
    z.string(),
    z.object({
      steps: z
        .array(
          z.object({
            name: z.string().optional(),
            uses: z.string().optional(),
            run: z.string().optional(),
            env: z.record(z.string(), z.unknown()).optional(),
            with: z.record(z.string(), z.unknown()).optional()
          })
        )
        .optional()
    })
  )
})

function loadWorkflow(relPath: string) {
  return WorkflowSchema.parse(
    parse(readFileSync(path.join(REPO_ROOT, relPath), 'utf8'))
  )
}

function getJobSteps(
  workflow: z.infer<typeof WorkflowSchema>,
  jobName: string
) {
  const job = new Map(Object.entries(workflow.jobs)).get(jobName)
  expect(job).toBeDefined()
  return job?.steps ?? []
}

describe('verify-pypi-wheel.py', () => {
  it('passes on a clean fixture wheel with no sourcemaps under the limit', () => {
    const dist = ownedTempDir('pypi-wheel-clean-')
    writeWheel(dist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl')

    const result = runVerify([dist])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('0 *.map files')
    expect(result.stderr).toBe('')
  })

  it('passes when the wheel size exactly equals --max-bytes and fails at +1 byte', () => {
    const dist = ownedTempDir('pypi-wheel-boundary-')
    const wheelPath = writeWheel(
      dist,
      'comfyui_frontend_package-1.62.3-py3-none-any.whl'
    )
    const exactBytes = statSync(wheelPath).size

    expect(runVerify([dist, '--max-bytes', String(exactBytes)]).status).toBe(0)

    const over = runVerify([dist, '--max-bytes', String(exactBytes - 1)])
    expect(over.status).toBe(1)
    expect(over.stderr).toContain('exceeding')
  })

  it('fails when the wheel exceeds the default 20 MiB limit', () => {
    const dist = ownedTempDir('pypi-wheel-oversized-')
    writeWheel(dist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl', [
      {
        name: 'comfyui_frontend_package/static/assets/big.bin',
        storedBytes: 20 * MIB + 1
      }
    ])

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('20.00 MiB')
  })

  it.for([
    'comfyui_frontend_package/static/assets/index-abc123.js.map',
    'comfyui_frontend_package/static/assets/index-abc123.css.map',
    'comfyui_frontend_package/static/assets/INDEX-ABC123.JS.MAP'
  ])('fails when the wheel contains %s', (mapEntry) => {
    const dist = ownedTempDir('pypi-wheel-map-')
    writeWheel(dist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl', [
      { name: 'comfyui_frontend_package/static/index.html', content: '<html>' },
      { name: mapEntry, content: '{"version":3}' }
    ])

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('*.map file(s)')
    expect(result.stderr).toContain(mapEntry)
  })

  it('fails when a .tar.gz sdist is present alongside the wheel', () => {
    const dist = ownedTempDir('pypi-wheel-sdist-and-wheel-')
    writeWheel(dist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl')
    writeFileSync(
      path.join(dist, 'comfyui_frontend_package-1.62.3.tar.gz'),
      'fake-sdist'
    )

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Unexpected sdist artifact(s)')
    expect(result.stderr).toContain('comfyui_frontend_package-1.62.3.tar.gz')
  })

  it('fails when only a .tar.gz sdist is present', () => {
    const dist = ownedTempDir('pypi-wheel-sdist-only-')
    writeFileSync(
      path.join(dist, 'comfyui_frontend_package-1.62.3.tar.gz'),
      'fake-sdist'
    )

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Unexpected sdist artifact(s)')
    expect(result.stderr).toContain('Expected exactly 1 .whl artifact')
  })

  it('fails when an unexpected non-wheel file is present', () => {
    const dist = ownedTempDir('pypi-wheel-extra-')
    writeWheel(dist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl')
    writeFileSync(path.join(dist, 'README.txt'), 'unexpected')

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Unexpected non-wheel entry/entries')
    expect(result.stderr).toContain('README.txt')
  })

  it('fails when dist contains zero wheels or multiple wheels', () => {
    const emptyDist = ownedTempDir('pypi-wheel-empty-')
    expect(runVerify([emptyDist]).status).toBe(1)

    const multiDist = ownedTempDir('pypi-wheel-multi-')
    writeWheel(multiDist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl')
    writeWheel(multiDist, 'comfyui_frontend_package-1.62.4-py3-none-any.whl')
    const multi = runVerify([multiDist])
    expect(multi.status).toBe(1)
    expect(multi.stderr).toContain('found 2')
  })

  it('fails when dist directory does not exist', () => {
    const missing = path.join(ownedTempDir('pypi-wheel-missing-'), 'nope')
    const result = runVerify([missing])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('does not exist')
  })

  it('fails cleanly on a corrupt wheel archive', () => {
    const dist = ownedTempDir('pypi-wheel-corrupt-')
    writeFileSync(
      path.join(dist, 'comfyui_frontend_package-1.62.3-py3-none-any.whl'),
      'not a zip archive'
    )

    const result = runVerify([dist])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Invalid wheel archive')
  })

  it.for(['lots', '-1'])('rejects invalid --max-bytes value %j', (badLimit) => {
    const dist = ownedTempDir('pypi-wheel-bad-arg-')
    const result = runVerify([dist, '--max-bytes', badLimit])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('must be a non-negative integer')
  })
})

describe('PyPI packaging sourcemap and wheel-only contracts', () => {
  it('excludes *.map files in comfyui_frontend_package/MANIFEST.in', () => {
    const manifest = readFileSync(
      path.join(REPO_ROOT, 'comfyui_frontend_package/MANIFEST.in'),
      'utf8'
    )
    const lines = manifest
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)

    const includeIdx = lines.findIndex((line) =>
      /^recursive-include\s+comfyui_frontend_package\/static\s+\*/.test(line)
    )
    const excludeIdx = lines.findIndex((line) =>
      /^(?:global-exclude|recursive-exclude\s+comfyui_frontend_package\/static)\s+\*\.map$/.test(
        line
      )
    )

    expect(includeIdx).toBeGreaterThanOrEqual(0)
    expect(excludeIdx).toBeGreaterThan(includeIdx)
  })

  it('release-weekly-comfyui.yaml disables sourcemaps, builds wheel-only, and verifies before publish', () => {
    const workflow = loadWorkflow(
      '.github/workflows/release-weekly-comfyui.yaml'
    )
    const steps = getJobSteps(workflow, 'publish-pypi')

    const checkoutScripts = steps.find(
      (step) => step.name === 'Check out release scripts'
    )
    expect(checkoutScripts?.with?.['sparse-checkout']).toBe('tools/ci/src/cicd')

    const buildProject = steps.find((step) => step.name === 'Build project')
    expect(buildProject?.env?.GENERATE_SOURCEMAP).toBe('false')

    const buildIdx = steps.findIndex(
      (step) => step.name === 'Build pypi package'
    )
    const verifyIdx = steps.findIndex(
      (step) => step.name === 'Verify pypi package'
    )
    const publishIdx = steps.findIndex(
      (step) => step.name === 'Publish pypi package'
    )

    expect(buildIdx).toBeGreaterThanOrEqual(0)
    expect(verifyIdx).toBeGreaterThan(buildIdx)
    expect(publishIdx).toBeGreaterThan(verifyIdx)

    expect(steps[buildIdx].run?.trim()).toBe('python -m build --wheel')

    const packagesDir = String(steps[publishIdx].with?.['packages-dir'] ?? '')
    expect(packagesDir).toBe('release/comfyui_frontend_package/dist')
    expect(steps[verifyIdx].run?.trim()).toBe(
      `python3 "$RUNNER_TEMP/cicd/verify-pypi-wheel.py" ${packagesDir}`
    )

    const stagedRoot = ownedTempDir('weekly-pypi-stage-')
    const stagedScript = path.join(stagedRoot, 'verify-pypi-wheel.py')
    const distDir = path.join(stagedRoot, packagesDir)
    copyFileSync(SCRIPT, stagedScript)
    mkdirSync(distDir, { recursive: true })
    writeWheel(distDir, 'comfyui_frontend_package-1.62.3-py3-none-any.whl')

    expect(runVerify([packagesDir], stagedScript, stagedRoot).status).toBe(0)
  })

  it('release-pypi-dev.yaml disables sourcemaps, builds wheel-only, and verifies before publish', () => {
    const workflow = loadWorkflow('.github/workflows/release-pypi-dev.yaml')
    const buildSteps = getJobSteps(workflow, 'build')
    const publishSteps = getJobSteps(workflow, 'publish_pypi')

    const buildProject = buildSteps.find(
      (step) => step.name === 'Build project'
    )
    expect(buildProject?.env?.GENERATE_SOURCEMAP).toBe('false')

    const buildIdx = publishSteps.findIndex(
      (step) => step.name === 'Build pypi package'
    )
    const verifyIdx = publishSteps.findIndex(
      (step) => step.name === 'Verify pypi package'
    )
    const publishIdx = publishSteps.findIndex(
      (step) => step.name === 'Publish pypi package'
    )

    expect(buildIdx).toBeGreaterThanOrEqual(0)
    expect(verifyIdx).toBeGreaterThan(buildIdx)
    expect(publishIdx).toBeGreaterThan(verifyIdx)

    expect(publishSteps[buildIdx].run?.trim()).toBe('python -m build --wheel')

    const packagesDir = String(
      publishSteps[publishIdx].with?.['packages-dir'] ?? ''
    )
    expect(packagesDir).toBe('comfyui_frontend_package/dist')
    expect(publishSteps[verifyIdx].run?.trim()).toBe(
      `python3 tools/ci/src/cicd/verify-pypi-wheel.py ${packagesDir}`
    )

    const workRoot = ownedTempDir('dev-pypi-stage-')
    const distDir = path.join(workRoot, packagesDir)
    mkdirSync(distDir, { recursive: true })
    writeWheel(distDir, 'comfyui_frontend_package-1.62.3.dev1-py3-none-any.whl')

    expect(runVerify([packagesDir], SCRIPT, workRoot).status).toBe(0)
  })
})
