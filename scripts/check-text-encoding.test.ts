import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { findNulByte, formatOffences, isTextPath } from './check-text-encoding'

const encoder = new TextEncoder()
const NUL = String.fromCodePoint(0)

function bytes(text: string): Uint8Array {
  return encoder.encode(text)
}

describe('check-text-encoding', () => {
  describe('findNulByte', () => {
    it('finds a NUL and reports the line it sits on', () => {
      const source = `const a = 1\nconst b = '${NUL}'\n`

      expect(findNulByte('a.ts', bytes(source))).toEqual({
        path: 'a.ts',
        line: 2,
        offset: 23
      })
    })

    it('finds a NUL past the 8000 bytes git itself inspects', () => {
      const padding = `// ${'x'.repeat(78)}\n`.repeat(120)
      const source = `${padding}const sep = '${NUL}'\n`

      expect(findNulByte('late.ts', bytes(source))?.line).toBe(121)
    })

    it('accepts a unicode escape written as text, which is the fix', () => {
      const source = "const sep = '\\u0000'\n"

      expect(findNulByte('a.ts', bytes(source))).toBeUndefined()
    })

    it.for([
      ['a tab', 0x09],
      ['a carriage return', 0x0d],
      ['a form feed', 0x0c],
      ['an escape, as ANSI colour-width tests embed', 0x1b],
      ['a vertical tab', 0x0b],
      ['a bell', 0x07],
      ['DEL', 0x7f]
    ] as const)('accepts %s, which git still diffs', ([, byte]) => {
      const source = `const a = '${String.fromCodePoint(byte)}'`

      expect(findNulByte('a.ts', bytes(source))).toBeUndefined()
    })

    it('accepts non-ASCII text', () => {
      const source = '// em dash — and an emoji 🎛\n'

      expect(findNulByte('a.ts', bytes(source))).toBeUndefined()
    })

    it('accepts an empty file', () => {
      expect(findNulByte('a.ts', bytes(''))).toBeUndefined()
    })
  })

  describe('isTextPath', () => {
    it.for([
      'src/a.ts',
      'src/A.vue',
      'docs/b.md',
      'c.yaml',
      'd.json',
      'README.MD',
      'docs/overview.MDX',
      'fixtures/node-info.PATCH'
    ] as const)('checks %s', (path) => {
      expect(isTextPath(path)).toBe(true)
    })

    it.for(['logo.png', 'font.woff2', 'clip.mp4', 'noext'] as const)(
      'skips %s',
      (path) => {
        expect(isTextPath(path)).toBe(false)
      }
    )
  })

  describe('formatOffences', () => {
    it('names the file, the line, the byte and the remedy', () => {
      const message = formatOffences([
        { path: 'src/a.ts', line: 17, offset: 632 }
      ])

      expect(message).toContain('src/a.ts:17')
      expect(message).toContain('byte 0x00 at offset 632')
      expect(message).toContain('unicode escape')
    })
  })
})

describe.skipIf(process.platform === 'win32')('the CLI', () => {
  const scriptPath = join(import.meta.dirname, 'check-text-encoding.ts')
  const tsxPath = join(import.meta.dirname, '..', 'node_modules', '.bin', 'tsx')
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null'
  }
  let repo: string

  function git(...args: string[]): void {
    execFileSync('git', args, { cwd: repo, stdio: 'pipe', env: gitEnv })
  }

  function write(path: string, contents: string): void {
    const absolute = join(repo, path)
    mkdirSync(dirname(absolute), { recursive: true })
    writeFileSync(absolute, contents)
  }

  function run(
    args: readonly string[] = [],
    env: NodeJS.ProcessEnv = {},
    entry = scriptPath
  ) {
    return spawnSync(tsxPath, [entry, ...args], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...gitEnv, ...env }
    })
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'nul-byte-guard-'))
    git('init', '--quiet')
    git('config', 'user.email', 'guard@example.test')
    git('config', 'user.name', 'Guard')
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  it('passes a repository with no NUL in it', () => {
    write('src/a.ts', "const sep = '\\u0000'\n")
    git('add', '.')

    expect(run().status).toBe(0)
    expect(run(['--all']).status).toBe(0)
  })

  it('judges the staged bytes, not the worktree copy', () => {
    write('src/a.ts', `const sep = '${NUL}'\n`)
    git('add', 'src/a.ts')
    write('src/a.ts', "const sep = '\\u0000'\n")

    const { status, stderr } = run()

    expect(status).toBe(1)
    expect(stderr).toContain('byte 0x00')
    expect(stderr).toContain('src/a.ts:1')
  })

  it('reads a staged path beginning with the index-stage syntax', () => {
    write('0:a.ts', `const sep = '${NUL}'\n`)
    write('a.ts', "const sep = '\\u0000'\n")
    git('add', '0:a.ts', 'a.ts')

    const { status, stderr } = run()

    expect(status).toBe(1)
    expect(stderr).toContain('byte 0x00')
    expect(stderr).toContain('0:a.ts:1')
  })

  it('judges an unstaged NUL under --all but not in a commit', () => {
    write('src/a.ts', "const sep = '\\u0000'\n")
    git('add', 'src/a.ts')
    git('commit', '--quiet', '-m', 'clean')
    write('src/a.ts', `const sep = '${NUL}'\n`)

    expect(run().status).toBe(0)
    expect(run(['--all']).stderr).toContain('src/a.ts:1')
  })

  it('passes deleted files: staged for removal, or gone from the worktree', () => {
    write('src/staged-removal.ts', 'const a = 1\n')
    write('src/worktree-removal.ts', 'const b = 2\n')
    git('add', '.')
    git('commit', '--quiet', '-m', 'two files')
    git('rm', '--quiet', 'src/staged-removal.ts')
    rmSync(join(repo, 'src/worktree-removal.ts'))

    expect(run()).toMatchObject({ status: 0, stderr: '' })
    expect(run(['--all'])).toMatchObject({ status: 0, stderr: '' })
  })

  it('rejects an unknown flag rather than falling back to staged mode', () => {
    expect(run(['--al']).status).toBe(1)
  })

  it('checks a non-ASCII path git would quote', () => {
    write('src/review-é.ts', `const sep = '${NUL}'\n`)
    git('add', '.')

    const staged = run()
    expect(staged.status).toBe(1)
    expect(staged.stderr).toContain('byte 0x00')
    expect(staged.stderr).toContain('src/review-é.ts:1')

    const all = run(['--all'])
    expect(all.status).toBe(1)
    expect(all.stderr).toContain('byte 0x00')
    expect(all.stderr).toContain('src/review-é.ts:1')
  })

  it('checks source when launched through a symlink', () => {
    const launcher = join(repo, 'checker.ts')
    symlinkSync(scriptPath, launcher)
    write('src/a.ts', `const sep = '${NUL}'\n`)
    git('add', 'src/a.ts')

    const result = run([], {}, launcher)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/a.ts:1')
  })

  it.for([
    { mode: 'staged', args: [] },
    { mode: 'tracked', args: ['--all'] }
  ])('reports an undecodable source path in $mode mode', ({ args }) => {
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: repo,
      encoding: 'utf8',
      env: gitEnv,
      input: 'const clean = true\n'
    }).trim()
    execFileSync('git', ['update-index', '-z', '--index-info'], {
      cwd: repo,
      env: gitEnv,
      input: Buffer.from(`100644 ${blob}\treview-é.ts${NUL}`, 'latin1')
    })

    const result = run(args)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      'Source path is not valid UTF-8: "review-\\351.ts"'
    )
  })

  it('checks a path containing a newline', () => {
    write('src/split\nname.ts', `const sep = '${NUL}'\n`)
    git('add', '.')

    const staged = run()
    expect(staged.status).toBe(1)
    expect(staged.stderr).toContain('byte 0x00')
    expect(staged.stderr).toContain('src/split\nname.ts:1')

    const all = run(['--all'])
    expect(all.status).toBe(1)
    expect(all.stderr).toContain('byte 0x00')
    expect(all.stderr).toContain('src/split\nname.ts:1')
  })

  it('fails rather than skipping a staged blob git cannot read', () => {
    write('src/a.ts', 'const a = 1\n')
    git('add', 'src/a.ts')
    const blob = execFileSync('git', ['rev-parse', ':0:src/a.ts'], {
      cwd: repo,
      encoding: 'utf8',
      env: gitEnv
    }).trim()
    rmSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)))

    const { status, stderr } = run()

    expect(status).toBe(1)
    expect(stderr).toContain('bad object :0:src/a.ts')
  })

  it('fails outside a repository rather than passing vacuously', () => {
    rmSync(join(repo, '.git'), { recursive: true, force: true })
    const env = { GIT_CEILING_DIRECTORIES: dirname(repo) }

    expect(run([], env).status).toBe(1)
    const all = run(['--all'], env)
    expect(all.status).toBe(1)
    expect(all.stderr).toContain('not a git repository')
  })
})
