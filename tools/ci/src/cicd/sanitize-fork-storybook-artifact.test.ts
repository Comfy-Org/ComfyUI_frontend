import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

const SCRIPT = path.join(
  import.meta.dirname,
  'sanitize-fork-storybook-artifact.sh',
)

function artifactDir() {
  const sandbox = mkdtempSync(path.join(tmpdir(), 'fork-storybook-'))
  onTestFinished(() => rmSync(sandbox, { recursive: true, force: true }))
  const root = path.join(sandbox, 'storybook-static')
  mkdirSync(root)
  writeFileSync(path.join(root, 'index.html'), '<html></html>')
  mkdirSync(path.join(root, 'assets'))
  writeFileSync(path.join(root, 'assets', 'app.js'), 'export {}')
  return { sandbox, root }
}

function sanitize(dir: string) {
  const result = spawnSync('bash', [SCRIPT, dir], { encoding: 'utf8' })
  return { status: result.status, stderr: result.stderr }
}

describe('sanitize-fork-storybook-artifact.sh', () => {
  it.for([
    ['_worker.js', 'file'],
    ['_worker.js', 'directory'],
    ['_routes.json', 'file'],
    ['functions', 'directory'],
    ['_headers', 'file'],
    ['_redirects', 'file'],
  ] as const)('strips a root %s %s', ([entry, kind]) => {
    const { root } = artifactDir()
    const target = path.join(root, entry)
    if (kind === 'directory') {
      mkdirSync(target)
      writeFileSync(path.join(target, 'index.js'), 'export default {}')
    } else {
      writeFileSync(target, 'export default {}')
    }

    expect(sanitize(root).status).toBe(0)
    expect(existsSync(target)).toBe(false)
    expect(existsSync(path.join(root, 'index.html'))).toBe(true)
    expect(existsSync(path.join(root, 'assets', 'app.js'))).toBe(true)
  })

  it('keeps a symlink that stays inside the artifact', () => {
    const { root } = artifactDir()
    symlinkSync('assets/app.js', path.join(root, 'alias.js'))

    expect(sanitize(root).status).toBe(0)
    expect(existsSync(path.join(root, 'alias.js'))).toBe(true)
  })

  it.for([
    ['an absolute path', '/etc/passwd'],
    ['a file beside the artifact', '../../outside.txt'],
    ['the artifact root itself', '..'],
  ] as const)('fails on a symlink to %s', ([, linkTarget]) => {
    const { sandbox, root } = artifactDir()
    writeFileSync(path.join(sandbox, 'outside.txt'), 'secret')
    mkdirSync(path.join(root, 'nested'))
    symlinkSync(linkTarget, path.join(root, 'nested', 'link'))

    const result = sanitize(root)

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('points outside the artifact directory')
  })

  it('fails when the artifact directory is itself a symlink', () => {
    const { sandbox, root } = artifactDir()
    const link = path.join(sandbox, 'linked')
    symlinkSync(root, link)

    expect(sanitize(link).status).not.toBe(0)
  })

  it('fails when the artifact directory is missing', () => {
    const { sandbox } = artifactDir()

    expect(sanitize(path.join(sandbox, 'missing')).status).not.toBe(0)
  })
})
