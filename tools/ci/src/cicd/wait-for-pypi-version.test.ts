import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPT = path.join(import.meta.dirname, 'wait-for-pypi-version.sh')

interface RunOptions {
  packageName?: string | null
  targetVersion?: string | null
  jsonAvailable?: boolean
  simpleResponses?: string[]
  timeoutSeconds?: number
  pollSeconds?: number
  failOnTimeout?: 'true' | 'false'
}

function writeWaitStubs(binDir: string): void {
  const curlStub = [
    '#!/usr/bin/env bash',
    'if [[ "$*" == *"/pypi/"*"/json"* ]]; then',
    '  [[ "${STUB_JSON_AVAILABLE:-true}" == "true" ]] && exit 0 || exit 22',
    'fi',
    'if [[ "$*" == *"/simple/"* ]]; then',
    '  idx=$(cat "$STUB_COUNT_FILE")',
    '  next=$((idx + 1))',
    '  printf "%s" "$next" > "$STUB_COUNT_FILE"',
    '  max=${STUB_SIMPLE_MAX:-0}',
    '  if ((idx > max)); then idx=$max; fi',
    '  cat "${STUB_DIR}/simple-${idx}.html"',
    '  exit 0',
    'fi',
    'echo "unexpected curl invocation: $*" >&2',
    'exit 99',
    ''
  ].join('\n')
  fs.writeFileSync(path.join(binDir, 'curl'), curlStub, { mode: 0o755 })
  fs.writeFileSync(
    path.join(binDir, 'sleep'),
    '#!/usr/bin/env bash\nexit 0\n',
    { mode: 0o755 }
  )
}

function setOptionalEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  value: string | null | undefined,
  fallback?: string
): void {
  if (value === null) {
    delete env[key]
    return
  }
  const resolved = value ?? fallback
  if (resolved !== undefined) env[key] = resolved
}

function buildWaitEnv(
  dir: string,
  binDir: string,
  outputFile: string,
  countFile: string,
  simpleCount: number,
  {
    jsonAvailable = true,
    timeoutSeconds = 1,
    pollSeconds = 0,
    packageName,
    targetVersion,
    failOnTimeout
  }: RunOptions
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    GITHUB_OUTPUT: outputFile,
    STUB_DIR: dir,
    STUB_COUNT_FILE: countFile,
    STUB_SIMPLE_MAX: String(Math.max(0, simpleCount - 1)),
    STUB_JSON_AVAILABLE: String(jsonAvailable),
    TIMEOUT_SECONDS: String(timeoutSeconds),
    POLL_SECONDS: String(pollSeconds)
  }
  setOptionalEnv(env, 'PACKAGE', packageName, 'comfyui-frontend-package')
  setOptionalEnv(env, 'TARGET_VERSION', targetVersion, '1.62.1')
  setOptionalEnv(env, 'FAIL_ON_TIMEOUT', failOnTimeout)
  return env
}

function runWait(options: RunOptions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-pypi-'))
  const binDir = path.join(dir, 'bin')
  fs.mkdirSync(binDir)
  const outputFile = path.join(dir, 'github-output')
  const countFile = path.join(dir, 'simple-count')
  fs.writeFileSync(outputFile, '')
  fs.writeFileSync(countFile, '0')

  const simpleResponses = options.simpleResponses ?? ['']
  simpleResponses.forEach((body, index) => {
    fs.writeFileSync(path.join(dir, `simple-${index}.html`), body)
  })

  writeWaitStubs(binDir)
  const result = spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: buildWaitEnv(
      dir,
      binDir,
      outputFile,
      countFile,
      simpleResponses.length,
      options
    )
  })

  const githubOutput = fs.readFileSync(outputFile, 'utf8')
  const simpleCalls = Number(fs.readFileSync(countFile, 'utf8'))
  fs.rmSync(dir, { recursive: true, force: true })
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    githubOutput,
    simpleCalls
  }
}

describe('wait-for-pypi-version.sh', () => {
  it.for([
    {
      label: 'standard wheel',
      html: '<a href="https://files.pythonhosted.org/packages/comfyui_frontend_package-1.62.1-py3-none-any.whl#sha256=abc">comfyui_frontend_package-1.62.1-py3-none-any.whl</a>'
    },
    {
      label: 'sdist tarball',
      html: '<a href="https://files.pythonhosted.org/packages/comfyui_frontend_package-1.62.1.tar.gz">comfyui_frontend_package-1.62.1.tar.gz</a>'
    },
    {
      label: 'wheel with build number',
      html: '<a href="/simple/pkg/comfyui_frontend_package-1.62.1-1-py3-none-any.whl">comfyui_frontend_package-1.62.1-1-py3-none-any.whl</a>'
    }
  ])('confirms an exact $label on /simple/', ({ html }) => {
    const res = runWait({ simpleResponses: [html], timeoutSeconds: 30 })

    expect(res.status).toBe(0)
    expect(res.githubOutput).toBe('confirmed=true\n')
  })

  it.for([
    {
      label: 'newer minor-patch prefix (1.62.10 wheel)',
      html: '<a href="/files/comfyui_frontend_package-1.62.10-py3-none-any.whl">comfyui_frontend_package-1.62.10-py3-none-any.whl</a>'
    },
    {
      label: 'newer minor-patch prefix (1.62.10 sdist)',
      html: '<a href="/files/comfyui_frontend_package-1.62.10.tar.gz">comfyui_frontend_package-1.62.10.tar.gz</a>'
    },
    {
      label: 'dev pre-release (.dev0)',
      html: '<a href="/files/comfyui_frontend_package-1.62.1.dev0-py3-none-any.whl">comfyui_frontend_package-1.62.1.dev0-py3-none-any.whl</a>'
    },
    {
      label: 'alpha pre-release (a1)',
      html: '<a href="/files/comfyui_frontend_package-1.62.1a1-py3-none-any.whl">comfyui_frontend_package-1.62.1a1-py3-none-any.whl</a>'
    },
    {
      label: 'regex-dot wildcard collision (1a62b1)',
      html: '<a href="/files/comfyui_frontend_package-1a62b1-py3-none-any.whl">comfyui_frontend_package-1a62b1-py3-none-any.whl</a>'
    },
    {
      label: 'different package sharing suffix',
      html: '<a href="/files/other_comfyui_frontend_package-1.62.1.tar.gz">other_comfyui_frontend_package-1.62.1.tar.gz</a>'
    },
    {
      label: 'same-line .dev0 followed by 1.62.10',
      html: '<a href="/files/comfyui_frontend_package-1.62.1.dev0.whl">x</a><a href="/files/comfyui_frontend_package-1.62.10.tar.gz">y</a>'
    }
  ])('rejects $label when waiting for 1.62.1', ({ html }) => {
    const res = runWait({
      simpleResponses: [html],
      timeoutSeconds: 1,
      failOnTimeout: 'true'
    })

    expect(res.status).toBe(1)
    expect(res.simpleCalls).toBeGreaterThan(0)
    expect(res.githubOutput).toBe('confirmed=false\n')
  })

  it('retries while /simple/ lags behind the JSON API and succeeds once published', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>'
      ],
      timeoutSeconds: 30,
      pollSeconds: 0
    })

    expect(res.status).toBe(0)
    expect(res.githubOutput).toBe('confirmed=true\n')
    expect(res.simpleCalls).toBe(2)
  })

  it('does not probe again once the next poll would pass the deadline', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>'
      ],
      timeoutSeconds: 1,
      pollSeconds: 20,
      failOnTimeout: 'true'
    })

    expect(res.status).toBe(1)
    expect(res.simpleCalls).toBe(1)
    expect(res.githubOutput).toBe('confirmed=false\n')
  })

  it('defaults FAIL_ON_TIMEOUT to false for backward compatibility', () => {
    const res = runWait({
      jsonAvailable: false,
      timeoutSeconds: 0
    })

    expect(res.status).toBe(0)
    expect(res.githubOutput).toBe('confirmed=false\n')
    expect(res.output).toContain('::warning::')
  })

  it('exits non-zero when FAIL_ON_TIMEOUT=true and the wait expires', () => {
    const res = runWait({
      jsonAvailable: false,
      timeoutSeconds: 0,
      failOnTimeout: 'true'
    })

    expect(res.status).toBe(1)
    expect(res.githubOutput).toBe('confirmed=false\n')
    expect(res.output).toContain('::error::')
  })

  it.for([
    { label: 'PACKAGE', overrides: { packageName: null } },
    { label: 'TARGET_VERSION', overrides: { targetVersion: null } }
  ])('fails fast when $label is unset', ({ label, overrides }) => {
    const res = runWait(overrides)

    expect(res.status).not.toBe(0)
    expect(res.output).toContain(`${label} is required`)
  })
})
