import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

import {
  changedTestLines,
  findChangedTests,
  planPlaywright,
} from './changed-tests'

const existing = `import { a } from './a'

describe('group', () => {
  it('first', () => {
    a(1)
  })
  it('second', () => {
    a(2)
  })
})
`

function lines(head: string, base = existing) {
  return changedTestLines('a.test.ts', base, head)
}

describe('changedTestLines', () => {
  it.for([
    {
      change: 'an added case',
      head: existing.replace(
        "  it('second'",
        "  it('new', () => {\n    a(3)\n  })\n  it('second'",
      ),
      expected: [7],
    },
    {
      change: 'an edited body',
      head: existing.replace('a(2)', 'a(5)'),
      expected: [7],
    },
    {
      change: 'a renamed describe',
      head: existing.replace("'group'", "'renamed'"),
      expected: [4, 7],
    },
    {
      change: 'reformatting, comments and a new import',
      head: `import { b } from './b'\n${existing.replace('a(1)', '// why\n\n      a(1)')}`,
      expected: [],
    },
    {
      change: 'a deleted case',
      head: existing.replace(/ {2}it\('second'[\s\S]*?\n {2}\}\)\n/, ''),
      expected: [],
    },
    {
      change: 'a new hook',
      head: existing.replace("  it('first'", "  beforeEach(a)\n  it('first'"),
      expected: [],
    },
  ])('selects $expected for $change', ({ head, expected }) => {
    expect(lines(head)).toEqual(expected)
  })

  it.for([
    {
      change: 'a case with a named body',
      base: '',
      head: "it('named', body)\n",
      expected: [1],
    },
    {
      change: 'a classic loop bound',
      base: "for (let n = 0; n < 1; n++) {\n  it('loops', () => {})\n}\n",
      head: "for (let n = 0; n < 2; n++) {\n  it('loops', () => {})\n}\n",
      expected: [2],
    },
    {
      change: 'a loop binding',
      base: "for (const { a: n } of rows) {\n  it('loops', () => {})\n}\n",
      head: "for (const { b: n } of rows) {\n  it('loops', () => {})\n}\n",
      expected: [2],
    },
    {
      change: 'a forEach callback binding',
      base: "[[1, 2]].forEach(([a, b]) => {\n  it('row', () => check(a))\n})\n",
      head: "[[1, 2]].forEach(([b, a]) => {\n  it('row', () => check(a))\n})\n",
      expected: [2],
    },
    {
      change: 'a map callback binding',
      base: "[[1, 2]].map(([a, b]) => {\n  it('row', () => check(a))\n})\n",
      head: "[[1, 2]].map(([b, a]) => {\n  it('row', () => check(a))\n})\n",
      expected: [2],
    },
    {
      change: 'a renamed aliased suite',
      base: "import { describe as group } from 'vitest'\ngroup('old', () => {\n  it('a', () => {})\n})\n",
      head: "import { describe as group } from 'vitest'\ngroup('new', () => {\n  it('a', () => {})\n})\n",
      expected: [3],
    },
    {
      change: 'a duplicated declaration',
      base: "it('twin', () => {})\n",
      head: "it('twin', () => {})\nit('twin', () => {})\n",
      expected: [2],
    },
  ])('selects $expected for $change', ({ base, head, expected }) => {
    expect(lines(head, base)).toEqual(expected)
  })

  it('points at the line that takes the title of a table case', () => {
    const head = `it.each([
  [1],
  [2],
])('adds %i', (n) => {})
`
    expect(lines(head, '')).toEqual([4])
  })

  it.for([
    'for (const n of [1]) {\n  it(`loops ${n}`, () => {})\n}\n',
    '[1].forEach((n) => {\n  it(`loops ${n}`, () => {})\n})\n',
    "describe.each([1])('%i', () => {\n  it('loops', () => {})\n})\n",
  ])('selects a generated case when its values grow: %s', (base) => {
    expect(lines(base.replace('[1]', '[1, 2]'), base)).toEqual([2])
  })

  it('reads an import renamed from a fixture', () => {
    const head = `import { agentTest as drafts } from './fixtures'
drafts('saved', async () => {})
`
    expect(lines(head, '')).toEqual([2])
  })

  it('reads fixture aliases and ignores steps, hooks and conditions', () => {
    const head = `test.beforeAll('setup', async () => {})
test.skip(({ browserName }) => browserName === 'webkit', 'why')
comfyPageFixture('aliased', async () => {
  await test.step('step', async () => {})
})
wstest('socket', { tag: '@cloud' }, async () => {})
const testWithOpener = test.extend({})
testWithOpener('extended', async () => {})
`
    expect(lines(head, '')).toEqual([3, 6, 8])
  })
})

describe('findChangedTests', () => {
  it('compares renamed and added files across commits by runner', () => {
    const repo = mkdtempSync(join(tmpdir(), 'changed-tests-'))
    onTestFinished(() => rmSync(repo, { recursive: true, force: true }))
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
        { cwd: repo },
      )
    const commit = (files: Record<string, string>) => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(repo, path)), { recursive: true })
        writeFileSync(join(repo, path), text)
      }
      git('add', '-A')
      git('commit', '-qm', 'change')
    }
    git('init', '-q')
    commit({ 'src/old.test.ts': existing, 'src/same.test.ts': existing })
    git('mv', 'src/old.test.ts', 'src/new.test.ts')
    commit({
      'src/new.test.ts': existing.replace('a(2)', 'a(5)'),
      'src/source.ts': "it('not a test file', () => {})\n",
      'browser_tests/tests/a.spec.ts': "test('e2e', async () => {})\n",
      'browser_tests/helper.test.ts': "it('unit', () => {})\n",
    })

    expect(findChangedTests(repo, 'HEAD^1', 'HEAD')).toEqual({
      vitest: ['browser_tests/helper.test.ts:1', 'src/new.test.ts:7'],
      playwright: ['browser_tests/tests/a.spec.ts:1'],
    })
  })
})

describe('planPlaywright', () => {
  it('groups targets by the build their projects need and reports the rest', () => {
    const billing = 'apps/billing-web/e2e/a.spec.ts:1'
    const [both, perf] = [
      'browser_tests/a.spec.ts:1',
      'browser_tests/p.spec.ts:1',
    ]

    expect(
      planPlaywright(
        [billing, both, perf],
        [
          { target: both, project: 'chromium' },
          { target: both, project: 'cloud' },
          { target: perf, project: 'performance' },
        ],
      ),
    ).toEqual({
      runs: [
        { variant: 'billing-web', projects: ['chromium'], targets: [billing] },
        { variant: 'localhost', projects: ['chromium'], targets: [both] },
        { variant: 'cloud', projects: ['cloud'], targets: [both] },
      ],
      skipped: [perf],
    })
  })
})
