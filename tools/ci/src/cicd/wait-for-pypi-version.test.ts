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
  jsonProbeSeconds?: number
  clockTickPerRead?: number
  simpleResponses?: string[]
  timeoutSeconds?: number
  pollSeconds?: number
  sleepOverrunSeconds?: number
}

function writeWaitStubs(binDir: string): void {
  const curlStub = [
    '#!/usr/bin/env bash',
    'max_time=""',
    'args=("$@")',
    'for ((i = 0; i < ${#args[@]}; i++)); do',
    '  [[ "${args[i]}" == "--max-time" ]] && max_time=${args[i + 1]}',
    'done',
    'printf "%s\\n" "$max_time" >> "$STUB_DIR/max-times"',
    'if [[ "$*" == *"/pypi/"*"/json"* ]]; then',
    '  echo $(($(cat "$STUB_DIR/clock") + STUB_JSON_SECONDS)) > "$STUB_DIR/clock"',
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
    '',
  ].join('\n')
  fs.writeFileSync(path.join(binDir, 'curl'), curlStub, { mode: 0o755 })
  fs.writeFileSync(
    path.join(binDir, 'sleep'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$1" >> "$STUB_DIR/sleeps"',
      'echo $(($(cat "$STUB_DIR/clock") + $1 + STUB_SLEEP_OVERRUN)) > "$STUB_DIR/clock"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  fs.writeFileSync(
    path.join(binDir, 'date'),
    [
      '#!/usr/bin/env bash',
      'now=$(cat "$STUB_DIR/clock")',
      'echo $((now + STUB_DATE_TICK)) > "$STUB_DIR/clock"',
      'echo "$now"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
}

function setOptionalEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  value: string | null | undefined,
  fallback?: string,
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
  countFile: string,
  simpleCount: number,
  {
    jsonAvailable = true,
    jsonProbeSeconds = 0,
    clockTickPerRead = 0,
    timeoutSeconds = 1,
    pollSeconds = 1,
    sleepOverrunSeconds = 0,
    packageName,
    targetVersion,
  }: RunOptions,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    STUB_DIR: dir,
    STUB_COUNT_FILE: countFile,
    STUB_SIMPLE_MAX: String(Math.max(0, simpleCount - 1)),
    STUB_JSON_AVAILABLE: String(jsonAvailable),
    STUB_JSON_SECONDS: String(jsonProbeSeconds),
    STUB_DATE_TICK: String(clockTickPerRead),
    TIMEOUT_SECONDS: String(timeoutSeconds),
    POLL_SECONDS: String(pollSeconds),
    STUB_SLEEP_OVERRUN: String(sleepOverrunSeconds),
  }
  setOptionalEnv(env, 'PACKAGE', packageName, 'comfyui-frontend-package')
  setOptionalEnv(env, 'TARGET_VERSION', targetVersion, '1.62.1')
  return env
}

function readLines(file: string): string[] {
  return fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    : []
}

function runWait(options: RunOptions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-pypi-'))
  const binDir = path.join(dir, 'bin')
  fs.mkdirSync(binDir)
  const countFile = path.join(dir, 'simple-count')
  fs.writeFileSync(countFile, '0')
  fs.writeFileSync(path.join(dir, 'clock'), '1000')

  const simpleResponses = options.simpleResponses ?? ['']
  simpleResponses.forEach((body, index) => {
    fs.writeFileSync(path.join(dir, `simple-${index}.html`), body)
  })

  writeWaitStubs(binDir)
  const result = spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: buildWaitEnv(dir, binDir, countFile, simpleResponses.length, options),
    timeout: 10_000,
  })

  const simpleCalls = Number(fs.readFileSync(countFile, 'utf8'))
  const sleeps = readLines(path.join(dir, 'sleeps'))
  const maxTimes = readLines(path.join(dir, 'max-times'))
  fs.rmSync(dir, { recursive: true, force: true })
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    simpleCalls,
    sleeps,
    maxTimes,
  }
}

describe('wait-for-pypi-version.sh', () => {
  it.for([
    {
      label: 'standard wheel',
      html: '<a href="https://files.pythonhosted.org/packages/comfyui_frontend_package-1.62.1-py3-none-any.whl#sha256=abc">comfyui_frontend_package-1.62.1-py3-none-any.whl</a>',
    },
    {
      label: 'sdist tarball',
      html: '<a href="https://files.pythonhosted.org/packages/comfyui_frontend_package-1.62.1.tar.gz">comfyui_frontend_package-1.62.1.tar.gz</a>',
    },
    {
      label: 'wheel with build number',
      html: '<a href="/simple/pkg/comfyui_frontend_package-1.62.1-1-py3-none-any.whl">comfyui_frontend_package-1.62.1-1-py3-none-any.whl</a>',
    },
  ])('confirms an exact $label on /simple/', ({ html }) => {
    const res = runWait({ simpleResponses: [html], timeoutSeconds: 30 })

    expect(res.status).toBe(0)
  })

  it.for([
    {
      label: 'newer minor-patch prefix (1.62.10 wheel)',
      html: '<a href="/files/comfyui_frontend_package-1.62.10-py3-none-any.whl">comfyui_frontend_package-1.62.10-py3-none-any.whl</a>',
    },
    {
      label: 'newer minor-patch prefix (1.62.10 sdist)',
      html: '<a href="/files/comfyui_frontend_package-1.62.10.tar.gz">comfyui_frontend_package-1.62.10.tar.gz</a>',
    },
    {
      label: 'dev pre-release (.dev0)',
      html: '<a href="/files/comfyui_frontend_package-1.62.1.dev0-py3-none-any.whl">comfyui_frontend_package-1.62.1.dev0-py3-none-any.whl</a>',
    },
    {
      label: 'alpha pre-release (a1)',
      html: '<a href="/files/comfyui_frontend_package-1.62.1a1-py3-none-any.whl">comfyui_frontend_package-1.62.1a1-py3-none-any.whl</a>',
    },
    {
      label: 'regex-dot wildcard collision (1a62b1)',
      html: '<a href="/files/comfyui_frontend_package-1a62b1-py3-none-any.whl">comfyui_frontend_package-1a62b1-py3-none-any.whl</a>',
    },
    {
      label: 'different package sharing suffix',
      html: '<a href="/files/other_comfyui_frontend_package-1.62.1.tar.gz">other_comfyui_frontend_package-1.62.1.tar.gz</a>',
    },
    {
      label: 'same-line .dev0 followed by 1.62.10',
      html: '<a href="/files/comfyui_frontend_package-1.62.1.dev0.whl">x</a><a href="/files/comfyui_frontend_package-1.62.10.tar.gz">y</a>',
    },
  ])('rejects $label when waiting for 1.62.1', ({ html }) => {
    const res = runWait({
      simpleResponses: [html],
      timeoutSeconds: 1,
    })

    expect(res.status).toBe(1)
    expect(res.simpleCalls).toBeGreaterThan(0)
  })

  it('retries while /simple/ lags behind the JSON API and succeeds once published', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      timeoutSeconds: 30,
      pollSeconds: 5,
    })

    expect(res.status).toBe(0)
    expect(res.simpleCalls).toBe(2)
  })

  it.for([
    {
      label: 'confirms a version published during',
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      expected: { status: 0, simpleCalls: 3, sleeps: ['20', '5'] },
    },
    {
      label: 'stops after',
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
      ],
      expected: { status: 1, simpleCalls: 3, sleeps: ['20', '5'] },
    },
  ])(
    '$label one final probe when less than a poll interval is left',
    ({ simpleResponses, expected }) => {
      const { status, simpleCalls, sleeps } = runWait({
        simpleResponses,
        timeoutSeconds: 30,
        pollSeconds: 20,
      })

      expect({ status, simpleCalls, sleeps }).toEqual(expected)
    },
  )

  it('does not probe again when no time is left for a request', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      timeoutSeconds: 1,
      pollSeconds: 20,
    })

    expect(res.status).toBe(1)
    expect(res.simpleCalls).toBe(1)
  })

  it('does not probe again when a late wakeup lands past the deadline', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      timeoutSeconds: 10,
      pollSeconds: 5,
      sleepOverrunSeconds: 6,
    })

    expect(res.sleeps).toEqual(['5'])
    expect(res.simpleCalls).toBe(1)
    expect(res.status).toBe(1)
  })

  it('skips a later index request when its JSON request runs past the deadline', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.0.tar.gz">old</a>',
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      timeoutSeconds: 25,
      pollSeconds: 5,
      jsonProbeSeconds: 15,
    })

    expect(res.simpleCalls).toBe(1)
    expect(res.status).toBe(1)
  })

  it('completes the first check when the clock ticks past a one-second deadline', () => {
    const res = runWait({
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      timeoutSeconds: 1,
      clockTickPerRead: 1,
    })

    expect(res.simpleCalls).toBe(1)
    expect(res.status).toBe(0)
  })

  it('rejects a version on the index while its JSON request fails', () => {
    const res = runWait({
      jsonAvailable: false,
      simpleResponses: [
        '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
      ],
      timeoutSeconds: 1,
    })

    expect(res.maxTimes).toEqual(['1'])
    expect(res.simpleCalls).toBe(0)
    expect(res.status).toBe(1)
  })

  it.for([
    { timeoutSeconds: 30, jsonProbeSeconds: 0, expected: ['20', '20'] },
    { timeoutSeconds: 5, jsonProbeSeconds: 0, expected: ['5', '5'] },
    { timeoutSeconds: 30, jsonProbeSeconds: 27, expected: ['20', '3'] },
  ])(
    'caps requests at the time left: $timeoutSeconds s budget, $jsonProbeSeconds s JSON request',
    ({ timeoutSeconds, jsonProbeSeconds, expected }) => {
      const res = runWait({
        simpleResponses: [
          '<a href="/files/comfyui_frontend_package-1.62.1-py3-none-any.whl">new</a>',
        ],
        timeoutSeconds,
        jsonProbeSeconds,
      })

      expect(res.maxTimes).toEqual(expected)
    },
  )

  it('fails with an error annotation when the wait expires', () => {
    const res = runWait({
      jsonAvailable: false,
      timeoutSeconds: 0,
    })

    expect(res.status).toBe(1)
    expect(res.output).toContain('::error::')
  })

  it.for([
    { label: 'PACKAGE', overrides: { packageName: null } },
    { label: 'TARGET_VERSION', overrides: { targetVersion: null } },
  ])('fails fast when $label is unset', ({ label, overrides }) => {
    const res = runWait(overrides)

    expect(res.status).not.toBe(0)
    expect(res.output).toContain(`${label} is required`)
  })
})
