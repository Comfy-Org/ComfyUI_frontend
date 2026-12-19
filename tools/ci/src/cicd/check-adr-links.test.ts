import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect } from 'vitest'

import { GIT_ENV, it, write } from './adrGitTestFixture'

const SCRIPT = path.join(import.meta.dirname, 'check-adr-links.sh')
const adrPath = (fileName: string): string => `docs/adr/${fileName}`

function runScript(dir: string) {
  return spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV }
  })
}

describe('check-adr-links', () => {
  it('passes when every referenced docs/adr path exists', ({
    repo: { dir, git }
  }) => {
    const realAdr = adrPath('CRDT-TEST-0001-real.md')
    write(dir, realAdr, '# real\n')
    write(dir, 'AGENTS.md', `see [x](${realAdr})\n`)
    git('add', '.')
    git('commit', '-m', 'fixture')

    const result = runScript(dir)
    expect(result.status).toBe(0)
  })

  it('fails and names the referencing file and the dangling path', ({
    repo: { dir, git }
  }) => {
    const realAdr = adrPath('CRDT-TEST-0001-real.md')
    const danglingAdr = adrPath('FOLLOWER-guessed-name.md')
    write(dir, realAdr, '# real\n')
    write(dir, '.agents/checks/guard.md', `required context: ${danglingAdr}\n`)
    git('add', '.')
    git('commit', '-m', 'fixture')
    const nestedDir = path.join(dir, 'scripts', 'cicd')
    fs.mkdirSync(nestedDir, { recursive: true })

    const result = runScript(nestedDir)
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('.agents/checks/guard.md')
    expect(result.stderr).toContain(danglingAdr)
  })

  it.for(['', './', '../../', '/'])(
    'ignores external ADR URLs but reports a dangling path prefixed with %s',
    (prefix, { repo: { dir, git } }) => {
      const danglingAdr = adrPath('CRDT-TEST-0001-missing.md')
      write(
        dir,
        'README.md',
        `https://github.com/example/package/blob/main/${danglingAdr}\n${prefix}${danglingAdr}\n`
      )
      git('add', '.')

      const result = runScript(dir)
      expect(result.status).toBe(1)
      expect(result.stderr).not.toContain('README.md:1')
      expect(result.stderr).toContain(`README.md:2 -> ${danglingAdr}`)
    }
  )

  it('ignores non-adr markdown references', ({ repo: { dir, git } }) => {
    write(dir, 'docs/architecture/ecs.md', '# ecs\n')
    write(
      dir,
      'README.md',
      'see docs/architecture/ecs.md and docs/NOT-AN-ADR.md\n'
    )
    git('add', '.')
    git('commit', '-m', 'fixture')

    const result = runScript(dir)
    expect(result.status).toBe(0)
  })

  it('ignores the ADR tooling tests, whose fixture paths never exist', ({
    repo: { dir, git }
  }) => {
    write(
      dir,
      'tools/ci/src/cicd/check-adr-evil-merge.test.ts',
      `write(dir, '${adrPath('TOPIC-0001.md')}', '# fixture\\n')\n`
    )
    git('add', '.')
    git('commit', '-m', 'fixture')

    const result = runScript(dir)
    expect(result.status).toBe(0)
  })

  it('still scans ordinary files under tools/ci/src/cicd', ({
    repo: { dir, git }
  }) => {
    write(
      dir,
      'tools/ci/src/cicd/check-adr-links.sh',
      `# see ${adrPath('TOPIC-0404-missing.md')}\n`
    )
    git('add', '.')
    git('commit', '-m', 'fixture')

    const result = runScript(dir)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(adrPath('TOPIC-0404-missing.md'))
  })

  it('propagates git grep errors', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adr-links-not-git-'))
    try {
      const result = runScript(dir)
      expect(result.status).toBe(128)
      expect(result.stderr).toContain('not a git repository')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('passes on the real repository (every tracked docs/adr reference resolves)', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../../../..')
    const result = runScript(repoRoot)
    if (result.status !== 0) {
      throw new Error(
        `dangling ADR refs on the current tree:\n${result.stderr}`
      )
    }
  })
})
