import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect } from 'vitest'

import { GIT_ENV, it, write } from './adrGitTestFixture'

const SCRIPT = path.join(import.meta.dirname, 'check-adr-evil-merge.sh')

function commitAll(
  git: (...args: string[]) => string,
  message: string,
): string {
  git('add', '.')
  git('commit', '-m', message)
  return git('rev-parse', 'HEAD').trim()
}

function runScript(dir: string, base: string, head = 'HEAD') {
  return spawnSync('bash', [SCRIPT, base, head], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV },
  })
}

function removeRootTree(
  dir: string,
  git: (...args: string[]) => string,
  rev: string,
): void {
  const tree = git('rev-parse', `${rev}^{tree}`).trim()
  fs.rmSync(path.join(dir, '.git/objects', tree.slice(0, 2), tree.slice(2)))
}

describe('check-adr-evil-merge', () => {
  function expectSilentPass(result: ReturnType<typeof runScript>): void {
    expect({ status: result.status, stderr: result.stderr }).toEqual({
      status: 0,
      stderr: '',
    })
    expect(result.stdout).toBe('')
  }

  it('passes when the range has no merge commits', ({ repo: { dir, git } }) => {
    write(dir, 'docs/adr/TOPIC-0001.md', '# adr\n')
    const base = commitAll(git, 'base')
    write(dir, 'src/index.ts', 'export {}\n')
    commitAll(git, 'ordinary commit adds an unrelated file')

    expectSilentPass(runScript(dir, base))
  })

  it.for(['TOPIC-0002.md', 'TOPIC-0002-café.md'])(
    'passes when the merge integrates an existing ADR named %s',
    (filename, { repo: { dir, git } }) => {
      write(dir, 'src/index.ts', 'export {}\n')
      const base = commitAll(git, 'base')
      git('checkout', '-b', 'feature')
      write(dir, `docs/adr/${filename}`, '# adr\n')
      commitAll(git, 'branch commit adds the ADR')
      git('checkout', 'main')
      git('merge', '--no-ff', '--no-edit', 'feature')

      expectSilentPass(runScript(dir, base))
    },
  )

  it('accepts an ADR inherited from the third parent', ({
    repo: { dir, git },
  }) => {
    write(dir, 'src/index.ts', 'export {}\n')
    const base = commitAll(git, 'base')
    git('checkout', '-b', 'feature')
    write(dir, 'src/feature.ts', 'export {}\n')
    commitAll(git, 'add feature')
    git('checkout', '-b', 'adr', base)
    write(dir, 'docs/adr/TOPIC-0002.md', '# adr\n')
    commitAll(git, 'add ADR')
    git('checkout', 'main')
    git('merge', '--no-ff', '--no-edit', 'feature', 'adr')

    expectSilentPass(runScript(dir, base))
  })

  it('fails when a merge commit introduces a docs/adr file present in neither parent', ({
    repo: { dir, git },
  }) => {
    write(dir, 'src/index.ts', 'export {}\n')
    commitAll(git, 'base')
    git('checkout', '-b', 'feature')
    write(dir, 'src/feature.ts', 'export {}\n')
    commitAll(git, 'branch commit')
    git('checkout', 'main')
    write(dir, 'src/main-drift.ts', 'export {}\n')
    const mainDrift = commitAll(git, 'main drifts independently')
    git('merge', '--no-ff', '--no-commit', 'feature')
    write(dir, 'docs/adr/TOPIC-0003-evil.md', '# smuggled\n')
    git('add', '.')
    git('commit', '-m', 'merge main and smuggle an ADR')

    expectSilentPass(runScript(dir, 'HEAD~2', mainDrift))
    const merge = git('rev-parse', 'HEAD').trim()
    expectSilentPass(runScript(dir, merge))
    write(dir, 'src/after-merge.ts', 'export {}\n')
    commitAll(git, 'ordinary commit after merge')
    const result = runScript(dir, mainDrift)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('docs/adr/TOPIC-0003-evil.md')
  })

  it('refuses to report a pass when a parent tree cannot be read', ({
    repo: { dir, git },
  }) => {
    write(dir, 'src/index.ts', 'export {}\n')
    const base = commitAll(git, 'base')
    git('checkout', '-b', 'feature')
    write(dir, 'docs/adr/TOPIC-0007.md', '# adr\n')
    const featureTip = commitAll(git, 'branch commit adds the ADR')
    git('checkout', 'main')
    write(dir, 'src/main-drift.ts', 'export {}\n')
    commitAll(git, 'main drifts independently')
    git('merge', '--no-ff', '--no-edit', 'feature')
    removeRootTree(dir, git, featureTip)

    const result = runScript(dir, base)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('cannot inspect parent')
  })

  it('refuses to report a pass when the diff cannot be inspected', ({
    repo: { dir, git },
  }) => {
    write(dir, 'src/index.ts', 'export {}\n')
    const base = commitAll(git, 'base')
    git('checkout', '-b', 'feature')
    write(dir, 'docs/adr/TOPIC-0008.md', '# adr\n')
    commitAll(git, 'branch commit adds the ADR')
    git('checkout', 'main')
    write(dir, 'src/main-drift.ts', 'export {}\n')
    const mainDrift = commitAll(git, 'main drifts independently')
    git('merge', '--no-ff', '--no-edit', 'feature')
    removeRootTree(dir, git, mainDrift)

    const result = runScript(dir, base)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('cannot inspect paths')
  })

  it('does not flag a merge that only resolves conflicts in files both parents already have', ({
    repo: { dir, git },
  }) => {
    write(dir, 'docs/adr/TOPIC-0004.md', '# adr\n')
    commitAll(git, 'base')
    git('checkout', '-b', 'feature')
    write(dir, 'docs/adr/TOPIC-0004.md', '# adr with branch edit\n')
    commitAll(git, 'branch edits the ADR')
    git('checkout', 'main')
    write(dir, 'docs/adr/TOPIC-0004.md', '# adr with main edit\n')
    const mainEdit = commitAll(git, 'main edits the ADR')
    expect(() => git('merge', '--no-ff', '--no-edit', 'feature')).toThrow()
    write(dir, 'docs/adr/TOPIC-0004.md', '# adr resolved\n')
    git('add', '.')
    git('commit', '--no-edit')

    expectSilentPass(runScript(dir, mainEdit))
  })

  it('is a no-op when the base is the all-zero new-branch sentinel', ({
    repo: { dir, git },
  }) => {
    write(dir, 'docs/adr/TOPIC-0005.md', '# adr\n')
    commitAll(git, 'base')

    expectSilentPass(runScript(dir, '0'.repeat(40)))
  })

  it.for(['docs/adr/diagram.svg', 'docs/adr/TOPIC-0001/companion.md'])(
    'ignores merge-added companion assets at %s',
    (filename, { repo: { dir, git } }) => {
      write(dir, 'src/index.ts', 'export {}\n')
      commitAll(git, 'base')
      git('checkout', '-b', 'feature')
      write(dir, 'src/feature.ts', 'export {}\n')
      commitAll(git, 'branch commit')
      git('checkout', 'main')
      write(dir, 'src/main-drift.ts', 'export {}\n')
      const mainDrift = commitAll(git, 'main drifts independently')
      git('merge', '--no-ff', '--no-commit', 'feature')
      write(dir, filename, 'companion asset\n')
      git('add', '.')
      git('commit', '-m', 'merge main and add an asset')

      expectSilentPass(runScript(dir, mainDrift))
    },
  )

  it('refuses to report a pass when the range cannot be resolved', ({
    repo: { dir, git },
  }) => {
    write(dir, 'docs/adr/TOPIC-0006.md', '# adr\n')
    commitAll(git, 'base')

    const result = runScript(dir, 'f'.repeat(40))
    expect(result.status).not.toBe(0)
    expect(result.status).not.toBe(1)
    expect(result.stderr).toContain('cannot resolve the revision range')
  })
})
