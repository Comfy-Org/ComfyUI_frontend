import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPT = path.join(import.meta.dirname, 'reconcile-latest-release.sh')

type Release = {
  tagName: string
  isDraft?: boolean
  isPrerelease?: boolean
  isLatest?: boolean
}

function toRestRelease(release: Release) {
  return {
    tag_name: release.tagName,
    draft: release.isDraft ?? false,
    prerelease: release.isPrerelease ?? false
  }
}

function chunkPages<T>(items: T[], size = 100): T[][] {
  if (items.length === 0) return [[]]
  const pages: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    pages.push(items.slice(i, i + size))
  }
  return pages
}

// Drives the real script with `gh` stubbed on PATH, so paginated API parsing,
// semver selection, and reassignment logic run for real without network calls.
function runReconcile(
  releases: Release[],
  options: {
    repo?: string | null
    pages?: Release[][]
    latestTag?: string | null
    latestError?: string
    listError?: string
  } = {}
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reconcile-latest-'))
  const binDir = path.join(dir, 'bin')
  fs.mkdirSync(binDir)
  const editLog = path.join(dir, 'edits.log')
  const apiLog = path.join(dir, 'api.log')
  const pagesFile = path.join(dir, 'pages.json')

  const restPages = (options.pages ?? chunkPages(releases)).map((page) =>
    page.map(toRestRelease)
  )
  fs.writeFileSync(pagesFile, JSON.stringify(restPages))

  const latestTag =
    options.latestTag !== undefined
      ? options.latestTag
      : (releases.find((r) => r.isLatest)?.tagName ??
        options.pages?.flat().find((r) => r.isLatest)?.tagName ??
        null)

  // Minimal `gh` shim: serve paginated REST releases, `/releases/latest`, and record `release edit --latest`.
  const ghStub = [
    '#!/usr/bin/env bash',
    'if [[ "$1" == "api" ]]; then',
    '  printf "%s\\n" "$*" >> "$STUB_API_LOG"',
    '  if [[ "$*" == *"--paginate --slurp"*"/releases?per_page=100"* ]]; then',
    '    if [[ -n "${STUB_LIST_ERROR:-}" ]]; then',
    '      echo "$STUB_LIST_ERROR" >&2',
    '      exit 1',
    '    fi',
    '    cat "$STUB_PAGES_FILE"',
    '    exit 0',
    '  fi',
    '  if [[ "$*" == *"/releases/latest"* ]]; then',
    '    if [[ -n "${STUB_LATEST_ERROR:-}" ]]; then',
    '      echo "$STUB_LATEST_ERROR" >&2',
    '      exit 1',
    '    fi',
    '    if [[ -n "${STUB_LATEST_TAG:-}" ]]; then',
    '      printf \'{"tag_name":"%s"}\\n\' "$STUB_LATEST_TAG"',
    '      exit 0',
    '    fi',
    '    echo "gh: Not Found (HTTP 404)" >&2',
    '    exit 1',
    '  fi',
    'fi',
    'if [[ "$1" == "release" && "$2" == "edit" ]]; then',
    '  printf "%s\\n" "$*" >> "$STUB_EDIT_LOG"',
    '  exit 0',
    'fi',
    'echo "unexpected gh invocation: $*" >&2',
    'exit 99',
    ''
  ].join('\n')
  fs.writeFileSync(path.join(binDir, 'gh'), ghStub, { mode: 0o755 })

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    STUB_PAGES_FILE: pagesFile,
    STUB_LATEST_TAG: latestTag ?? '',
    STUB_LATEST_ERROR: options.latestError ?? '',
    STUB_LIST_ERROR: options.listError ?? '',
    STUB_EDIT_LOG: editLog,
    STUB_API_LOG: apiLog,
    GITHUB_STEP_SUMMARY: ''
  }
  if (options.repo === null) {
    delete env.REPO
  } else {
    env.REPO = options.repo ?? 'Comfy-Org/ComfyUI_frontend'
  }

  const result = spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env
  })

  const edits = fs.existsSync(editLog)
    ? fs
        .readFileSync(editLog, 'utf8')
        .split('\n')
        .filter((line) => line.length > 0)
    : []
  const apiCalls = fs.existsSync(apiLog)
    ? fs
        .readFileSync(apiLog, 'utf8')
        .split('\n')
        .filter((line) => line.length > 0)
    : []

  fs.rmSync(dir, { recursive: true, force: true })
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    edits,
    apiCalls
  }
}

describe('reconcile-latest-release.sh', () => {
  it('reassigns latest to the highest stable semver when it lags', () => {
    const { status, edits, apiCalls } = runReconcile([
      { tagName: 'v1.47.9', isLatest: true },
      { tagName: 'v1.48.0' }
    ])

    expect(status).toBe(0)
    expect(edits).toEqual([
      'release edit v1.48.0 --repo Comfy-Org/ComfyUI_frontend --latest'
    ])
    expect(apiCalls).toEqual([
      'api --paginate --slurp repos/Comfy-Org/ComfyUI_frontend/releases?per_page=100',
      'api repos/Comfy-Org/ComfyUI_frontend/releases/latest'
    ])
  })

  it('is a no-op when latest already matches the highest release', () => {
    const { status, output, edits } = runReconcile([
      { tagName: 'v1.47.9' },
      { tagName: 'v1.48.0', isLatest: true }
    ])

    expect(status).toBe(0)
    expect(edits).toEqual([])
    expect(output).toContain('already matches')
  })

  it('orders versions numerically, not lexically (v1.47.10 > v1.47.9)', () => {
    // A plain string sort would pick v1.47.9; sort -V must win here.
    const { status, edits } = runReconcile([
      { tagName: 'v1.47.9', isLatest: true },
      { tagName: 'v1.47.10' }
    ])

    expect(status).toBe(0)
    expect(edits).toEqual([
      'release edit v1.47.10 --repo Comfy-Org/ComfyUI_frontend --latest'
    ])
  })

  it('ignores drafts, prereleases, and other packages’ tags', () => {
    const { status, edits } = runReconcile([
      { tagName: 'v1.48.0', isLatest: true },
      { tagName: 'v2.0.0', isDraft: true },
      { tagName: 'v1.49.0-rc.1', isPrerelease: true },
      { tagName: 'design-system@3.1.0' },
      { tagName: 'desktop-ui@1.0.0' },
      { tagName: '1.99.0' },
      { tagName: 'v1.48.1' }
    ])

    expect(status).toBe(0)
    // Highest *stable frontend* semver is v1.48.1, not the draft v2.0.0.
    expect(edits).toEqual([
      'release edit v1.48.1 --repo Comfy-Org/ComfyUI_frontend --latest'
    ])
  })

  it('paginates across more than 1000 releases without truncating', () => {
    const earlyReleases = Array.from({ length: 1000 }, (_, index) => ({
      tagName: `v1.0.${index}`,
      isLatest: index === 0
    }))
    const pages = [...chunkPages(earlyReleases, 100), [{ tagName: 'v1.99.0' }]]

    const { status, edits } = runReconcile([], { pages })

    expect(status).toBe(0)
    expect(edits).toEqual([
      'release edit v1.99.0 --repo Comfy-Org/ComfyUI_frontend --latest'
    ])
  })

  it('assigns latest when GitHub currently has no latest release (HTTP 404)', () => {
    const { status, edits } = runReconcile([{ tagName: 'v1.48.0' }], {
      latestTag: null
    })

    expect(status).toBe(0)
    expect(edits).toEqual([
      'release edit v1.48.0 --repo Comfy-Org/ComfyUI_frontend --latest'
    ])
  })

  it('fails closed when GitHub latest lookup errors (non-404)', () => {
    const { status, output, edits } = runReconcile([{ tagName: 'v1.48.0' }], {
      latestError: 'gh: Internal Server Error (HTTP 500)'
    })

    expect(status).not.toBe(0)
    expect(output).toContain('HTTP 500')
    expect(edits).toEqual([])
  })

  it('fails closed when paginated release listing errors', () => {
    const { status, output, edits } = runReconcile([{ tagName: 'v1.48.0' }], {
      listError: 'gh: API rate limit exceeded (HTTP 403)'
    })

    expect(status).not.toBe(0)
    expect(output).toContain('HTTP 403')
    expect(edits).toEqual([])
  })

  it('exits cleanly with a warning when no stable semver release exists', () => {
    const { status, output, edits } = runReconcile([
      { tagName: 'v2.0.0', isDraft: true },
      { tagName: 'design-system@3.1.0' }
    ])

    expect(status).toBe(0)
    expect(edits).toEqual([])
    expect(output).toContain('No stable semver releases found')
  })

  it('exits non-zero with a clear error when REPO is unset', () => {
    const { status, output, edits } = runReconcile([{ tagName: 'v1.48.0' }], {
      repo: null
    })

    expect(status).not.toBe(0)
    expect(output).toContain('REPO is required')
    expect(edits).toEqual([])
  })
})
