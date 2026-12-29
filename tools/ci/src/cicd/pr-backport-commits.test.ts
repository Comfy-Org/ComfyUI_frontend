import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

describe('pr-backport cherry-pick step', () => {
  const SCRIPT = resolve('tools/ci/src/cicd/pr-backport-commits.sh')
  const PR_NUMBER = '21829'
  const TARGET = 'core/1.0'

  let dir: string
  let work: string

  function git(...args: string[]): string {
    return execFileSync('git', args, { cwd: work, encoding: 'utf8' }).trim()
  }

  function commitFile(content: string, message: string): string {
    writeFileSync(join(work, 'file.txt'), content)
    git('add', 'file.txt')
    git('commit', '--quiet', '-m', message)
    return git('rev-parse', 'HEAD')
  }

  function runBackport(mergeCommit: string) {
    git('push', '--quiet', 'origin', 'main', TARGET)
    writeFileSync(
      join(dir, 'gh'),
      `#!/usr/bin/env bash\necho '{"title":"Change","mergeCommit":{"oid":"${mergeCommit}"}}'\n`,
    )
    chmodSync(join(dir, 'gh'), 0o755)
    const output = join(dir, 'github-output')
    writeFileSync(output, '')
    const result = spawnSync('bash', ['--noprofile', '--norc', SCRIPT], {
      cwd: work,
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        HOME: dir,
        GITHUB_OUTPUT: output,
        EVENT_NAME: 'workflow_dispatch',
        PR_NUMBER,
        PENDING_TARGETS: TARGET,
      },
      encoding: 'utf8',
    })
    expect(result.status).toBe(0)
    return { ...result, outputs: readFileSync(output, 'utf8') }
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pr-backport-commits-'))
    work = join(dir, 'work')
    execFileSync('git', ['init', '--quiet', '--bare', join(dir, 'origin.git')])
    execFileSync('git', ['init', '--quiet', '-b', 'main', work])
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'test')
    git('remote', 'add', 'origin', join(dir, 'origin.git'))
    commitFile('one\n', 'base')
    git('branch', TARGET)
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('skips a target that already has the change by hand without failing it or reporting a conflict', () => {
    git('checkout', '--quiet', TARGET)
    commitFile('two\n', 'hand-made backport')
    git('checkout', '--quiet', 'main')
    const mergeCommit = commitFile('two\n', 'change')

    const { outputs } = runBackport(mergeCommit)

    expect(outputs).toContain(`already-applied=${TARGET} `)
    expect(outputs).toContain('failed=\n')
    expect(outputs).toContain('success=\n')
  })

  it('still reports a real conflict', () => {
    git('checkout', '--quiet', TARGET)
    commitFile('three\n', 'diverged')
    git('checkout', '--quiet', 'main')
    const mergeCommit = commitFile('two\n', 'change')

    const { outputs } = runBackport(mergeCommit)

    expect(outputs).toContain(`failed=${TARGET}:conflicts:file.txt, `)
  })

  it('reports a cherry-pick that fails before it starts as a failure, not as already applied', () => {
    git('checkout', '--quiet', '-b', 'feature')
    commitFile('two\n', 'feature change')
    git('checkout', '--quiet', 'main')
    writeFileSync(join(work, 'main.txt'), 'main\n')
    git('add', 'main.txt')
    git('commit', '--quiet', '-m', 'main change')
    git('merge', '--quiet', '--no-ff', 'feature', '-m', 'merge')
    const mergeCommit = git('rev-parse', 'HEAD')

    const { outputs } = runBackport(mergeCommit)

    expect(outputs).toContain(`failed=${TARGET}:conflicts: `)
    expect(outputs).toContain('already-applied=\n')
  })

  it('pushes a clean cherry-pick', () => {
    const mergeCommit = commitFile('two\n', 'change')

    const { outputs } = runBackport(mergeCommit)

    expect(outputs).toContain(
      `success=${TARGET}:backport-${PR_NUMBER}-to-core-1.0 `,
    )
  })
})
