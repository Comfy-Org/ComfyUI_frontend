import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

const SCRIPT = '.github/actions/preview-gate/check-sender.sh'
const API = 'https://api.test'
const MEMBERS_URL = `${API}/orgs/Comfy-Org/members/alice`
const PERMISSION_URL = `${API}/repos/Comfy-Org/ComfyUI_frontend/collaborators/alice/permission`

const FAKE_CURL = [
  '#!/bin/bash',
  'for ((i = 1; i <= $#; i++)); do',
  '  next=$((i + 1))',
  '  case "${!i}" in',
  '    --output) body="${!next}" ;;',
  '    --config) cat "${!next}" >> "$FAKE_LOG" ;;',
  '  esac',
  'done',
  'echo "url ${!#}" >> "$FAKE_LOG"',
  'printf "%s" "$FAKE_BODY" > "$body"',
  'printf "%s" "$FAKE_STATUS"',
  'exit "$FAKE_EXIT"',
].join('\n')

interface Scenario {
  name: string
  env?: Record<string, string>
  fake?: { status: string; body?: string; exit?: string }
  allowed: 'true' | 'false'
  requested?: string
  token?: string
}

const scenarios: Scenario[] = [
  {
    name: 'a member of the org with the App configured',
    fake: { status: '204' },
    allowed: 'true',
    requested: MEMBERS_URL,
    token: 'app-token',
  },
  {
    name: 'a non-member of the org',
    fake: { status: '404' },
    allowed: 'false',
    requested: MEMBERS_URL,
  },
  {
    name: 'an org membership lookup that errors',
    fake: { status: '500' },
    allowed: 'false',
    requested: MEMBERS_URL,
  },
  {
    name: 'an org membership lookup that cannot connect',
    fake: { status: '000', exit: '7' },
    allowed: 'false',
    requested: MEMBERS_URL,
  },
  {
    name: 'an org membership lookup whose transfer fails after a 204',
    fake: { status: '204', exit: '18' },
    allowed: 'false',
    requested: MEMBERS_URL,
  },
  {
    name: 'the App configured without a minted token',
    env: { MEMBERSHIP_TOKEN: '' },
    allowed: 'false',
  },
  {
    name: 'a half-configured App',
    env: { GATE_MODE: 'misconfigured' },
    allowed: 'false',
  },
  ...['write', 'admin'].map((permission): Scenario => ({
    name: `a ${permission} collaborator without the App`,
    env: { GATE_MODE: 'repo-writer' },
    fake: { status: '200', body: JSON.stringify({ permission }) },
    allowed: 'true',
    requested: PERMISSION_URL,
    token: 'repo-token',
  })),
  ...['read', 'none'].map((permission): Scenario => ({
    name: `a ${permission} collaborator without the App`,
    env: { GATE_MODE: 'repo-writer' },
    fake: { status: '200', body: JSON.stringify({ permission }) },
    allowed: 'false',
    requested: PERMISSION_URL,
  })),
  {
    name: 'a permission lookup with an unreadable body',
    env: { GATE_MODE: 'repo-writer' },
    fake: { status: '200', body: '<html>' },
    allowed: 'false',
    requested: PERMISSION_URL,
  },
  {
    name: 'a permission lookup whose transfer fails after a 200 write',
    env: { GATE_MODE: 'repo-writer' },
    fake: {
      status: '200',
      body: JSON.stringify({ permission: 'write' }),
      exit: '18',
    },
    allowed: 'false',
    requested: PERMISSION_URL,
  },
  {
    name: 'a non-collaborator without the App',
    env: { GATE_MODE: 'repo-writer' },
    fake: { status: '404' },
    allowed: 'false',
    requested: PERMISSION_URL,
  },
  {
    name: 'a permission lookup that errors',
    env: { GATE_MODE: 'repo-writer' },
    fake: { status: '502' },
    allowed: 'false',
    requested: PERMISSION_URL,
  },
  {
    name: 'a fork head repository',
    env: { HEAD_REPO: 'someone/ComfyUI_frontend' },
    allowed: 'false',
  },
  {
    name: 'a deleted fork head repository',
    env: { HEAD_REPO: '' },
    allowed: 'false',
  },
  {
    name: 'a bot outside the allowlist',
    env: { SENDER_LOGIN: 'some-app[bot]', SENDER_TYPE: 'Bot' },
    allowed: 'false',
  },
  {
    name: 'a bot sender type with a plain login',
    env: { SENDER_LOGIN: 'machine-user', SENDER_TYPE: 'Bot' },
    allowed: 'false',
  },
  ...[
    { mode: 'org-member', allowed: 'true' as const },
    { mode: 'repo-writer', allowed: 'true' as const },
    { mode: 'misconfigured', allowed: 'false' as const },
    { mode: '', allowed: 'false' as const },
    { mode: 'something-else', allowed: 'false' as const },
  ].map(({ mode, allowed }): Scenario => ({
    name: `gate mode '${mode}' with a bot in the allowlist`,
    env: {
      SENDER_LOGIN: 'trusted[bot]',
      SENDER_TYPE: 'Bot',
      BOT_ALLOWLIST: 'other[bot], trusted[bot]',
      GATE_MODE: mode,
    },
    allowed,
  })),
  {
    name: 'a login that could escape the API path',
    env: { SENDER_LOGIN: '../../x' },
    allowed: 'false',
  },
  {
    name: 'a missing sender',
    env: { SENDER_LOGIN: '' },
    allowed: 'false',
  },
]

describe('preview gate sender check', () => {
  it.for(scenarios)('allowed=$allowed for $name', (scenario) => {
    const directory = mkdtempSync(join(tmpdir(), 'preview-gate-'))
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
    const output = join(directory, 'output')
    const log = join(directory, 'log')
    writeFileSync(output, '')
    writeFileSync(log, '')
    writeFileSync(join(directory, 'curl'), FAKE_CURL, { mode: 0o755 })

    const result = spawnSync('bash', ['--noprofile', '--norc', SCRIPT], {
      encoding: 'utf8',
      env: {
        PATH: `${directory}:${process.env.PATH}`,
        GITHUB_OUTPUT: output,
        GITHUB_API_URL: API,
        REPOSITORY: 'Comfy-Org/ComfyUI_frontend',
        HEAD_REPO: 'Comfy-Org/ComfyUI_frontend',
        SENDER_LOGIN: 'alice',
        SENDER_TYPE: 'User',
        ORG: 'Comfy-Org',
        BOT_ALLOWLIST: '',
        GATE_MODE: 'org-member',
        MEMBERSHIP_TOKEN: 'app-token',
        REPO_TOKEN: 'repo-token',
        FAKE_LOG: log,
        FAKE_STATUS: scenario.fake?.status ?? '',
        FAKE_BODY: scenario.fake?.body ?? '',
        FAKE_EXIT: scenario.fake?.exit ?? '0',
        ...scenario.env,
      },
    })

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const outputs = Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split(/=(.*)/s, 2)),
    )
    expect(outputs.allowed).toBe(scenario.allowed)
    expect(outputs.reason).not.toBe('')
    const calls = readFileSync(log, 'utf8')
    const requested = calls.match(/^url (.*)$/m)?.[1]
    expect(requested).toBe(scenario.requested)
    if (scenario.token)
      expect(calls).toContain(`Authorization: Bearer ${scenario.token}`)
  })
})
