// @vitest-environment node

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const pluginPath = fileURLToPath(new URL('./comfy.ts', import.meta.url))
const oxlintEntry = fileURLToPath(
  new URL('../../node_modules/oxlint/bin/oxlint', import.meta.url),
)

const invalidFixture = `import {
  afterEach as cleanup,
  afterAll as suiteCleanup,
  beforeAll as suiteSetup,
  beforeEach as setup,
  describe,
  it,
  vi as vitest
} from 'vitest'
import * as Vitest from 'vitest'

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.clearAllMocks()
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

setup(() => vitest.clearAllMocks())
cleanup(() => vitest.resetAllMocks())
suiteSetup(() => vitest.restoreAllMocks())
suiteCleanup(() => vitest.unstubAllGlobals())
Vitest.beforeEach(() => Vitest.vi.restoreAllMocks())
Vitest.afterEach(() => Vitest.vi.unstubAllGlobals())

describe('nested suite', () => {
  afterEach(() => vi.unstubAllEnvs())
})

beforeEach(() => {
  if (globalThis.location) vi.clearAllMocks()
})

afterEach(() => vi.resetAllMocks())

beforeEach(async () => {
  await Promise.resolve()
  vi.restoreAllMocks()
})

beforeEach(() => {
  vi['unstubAllGlobals']()
  vi?.unstubAllEnvs?.()
})

beforeEach(() => {
  const deferred = () => vi.clearAllMocks()
  function helper() {
    vi.resetAllMocks()
  }
  class Deferred {
    cleanup = vi.restoreAllMocks()
  }
  void deferred
  void helper
  void Deferred
})

beforeEach(() => {
  // oxlint-disable-next-line comfy/no-redundant-vitest-cleanup -- this fixture verifies intentional suppression
  vi.clearAllMocks()
})

vi.stubGlobal('fetch', () => undefined)
vi.spyOn(console, 'error')
vitest.stubGlobal('Worker', class {})
Vitest.vi.spyOn(console, 'warn')
if (globalThis.location) vi.stubGlobal('location', undefined)
class ModuleDeferred {
  spy = vi.spyOn(console, 'info')
  static activeSpy = vi.spyOn(console, 'debug')
}
void ModuleDeferred

vi.mock('./module')
vi.fn(() => true)

const cleanupMethod = 'clearAllMocks'
const hookMethod = 'beforeEach'
const viMember = 'vi'
beforeEach(() => {
  vi[cleanupMethod]()
})
Vitest[hookMethod](() => vi.clearAllMocks())
Vitest[viMember].clearAllMocks()

beforeEach(() => {
  const vi = { clearAllMocks() {} }
  vi.clearAllMocks()
})

function register(beforeEach: (callback: () => void) => void) {
  beforeEach(() => vi.restoreAllMocks())
}
void register

{
  const vi = { spyOn() {} }
  vi.spyOn()
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => undefined)
  vi.spyOn(console, 'error')
})

it('allows cleanup and mock installation in tests', () => {
  vi.clearAllMocks()
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.stubGlobal('fetch', () => undefined)
  vi.spyOn(console, 'error')
  const mock = vi.fn()
  mock.mockClear()
  mock.mockReset().mockImplementation(() => true)
  mock.mockRestore()
})

lateSetup(() => lateVi.clearAllMocks())
lateVi.stubGlobal('late', true)
import { beforeEach as lateSetup, vi as lateVi } from 'vitest'

beforeAll(() => vi.restoreAllMocks())
afterAll(() => vi.unstubAllGlobals())
suiteSetup(() => vitest.stubGlobal('suite', true))
beforeAll(() => vi.spyOn(console, 'log'))
Vitest.beforeAll(() => Vitest.vi.stubGlobal('suite', true))

beforeEach(() => {
  vi.useRealTimers()
  vi.clearAllTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllTimers()
})

afterAll(() => {
  vi.useFakeTimers()
  setTimeout(() => undefined, 1)
  vi.clearAllTimers()
  vi.useRealTimers()
})
`

const unrelatedFixture = `const vi = {
  clearAllMocks() {},
  spyOn() {},
  stubGlobal() {}
}

function beforeEach(callback: () => void) {
  callback()
}

beforeEach(() => vi.clearAllMocks())
vi.spyOn()
vi.stubGlobal()
`

const liteGraphFixture = `import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  onTestFinished,
  suite
} from 'vitest'
import { LiteGraph as Graph } from '@/lib/litegraph/src/litegraph'
import { LiteGraph as RelativeGraph } from './litegraph'

Graph.registerNodeType('module', class {})
RelativeGraph.registerNodeType('relative-module', class {})
beforeAll(() => Graph.registerNodeType('suite', class {}))
beforeEach(() => Graph.registerNodeType('test', class {}))
describe('collection registration', () => {
  Graph.registerNodeType('describe', class {})
})
suite('collection registration alias', () => {
  Graph.registerNodeType('suite-alias', class {})
})
describe.sequential('modified collection registration', () => {
  Graph.registerNodeType('describe-sequential', class {})
})
suite.concurrent('modified collection registration alias', () => {
  Graph.registerNodeType('suite-concurrent', class {})
})
describe.each([1])('parameterized collection registration', () => {
  Graph.registerNodeType('describe-each', class {})
})
suite.each([1])('parameterized collection registration alias', () => {
  Graph.registerNodeType('suite-each', class {})
})
describe.for([1])('parameterized collection registration', () => {
  Graph.registerNodeType('describe-for', class {})
})
suite.for([1])('parameterized collection registration alias', () => {
  Graph.registerNodeType('suite-for', class {})
})
describe.skipIf(true)('conditional collection registration', () => {
  Graph.registerNodeType('describe-skip-if', class {})
})
suite.runIf(true)('conditional collection registration alias', () => {
  Graph.registerNodeType('suite-run-if', class {})
})
describe.skipIf(true).sequential('modified conditional registration', () => {
  Graph.registerNodeType('describe-skip-if-sequential', class {})
})
suite.runIf(true).concurrent('modified conditional registration alias', () => {
  Graph.registerNodeType('suite-run-if-concurrent', class {})
})

afterAll(() => Graph.unregisterNodeType('suite'))
afterEach(() => Graph.clearRegisteredTypes())
onTestFinished(() => Graph.unregisterNodeType('finished'))
it('allows per-test registration', () => {
  Graph.registerNodeType('inline', class {})
  Graph.unregisterNodeType('inline')
  Graph.clearRegisteredTypes()
})

const LiteGraph = {
  registerNodeType() {},
  unregisterNodeType() {},
  clearRegisteredTypes() {}
}
LiteGraph.registerNodeType()
LiteGraph.unregisterNodeType()
LiteGraph.clearRegisteredTypes()
`

const mockInstanceFixture = `import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest'

const mock = vi.fn()
const other = vi.fn()

afterEach(() => mock.mockRestore())
afterAll(() => {
  mock.mockClear()
})
beforeAll(() => vi.mocked(mock).mockReset())
describe('leading cleanup', () => {
  beforeEach(() => {
    other.mockClear()
    mock.mockReset().mockReturnValue(2)
    render()
    other.mockClear()
  })
})
describe('concise optional cleanup', () => {
  beforeEach(() => mock?.mockClear())
})
describe('concise cleanup', () => {
  beforeEach(() => mock.mockClear())
})
describe('reset after configuration', () => {
  beforeEach(() => {
    mock.mockReturnValue(1)
    mock.mockReset()
  })
})
describe('restore after configuration', () => {
  beforeEach(() => {
    mock.mockReturnValue(1)
    mock.mockRestore()
  })
})
describe('nested setup', () => {
  beforeEach(() => {
    if (globalThis.location) {
      render()
      mock.mockClear()
    }
  })
})
describe('earlier hook in the same suite', () => {
  beforeEach(() => render())
  beforeEach(() => mock.mockClear())
})
describe('outer hook', () => {
  beforeEach(() => render())
  describe('inner suite', () => {
    beforeEach(() => mock.mockClear())
  })
})
describe('later hook in the same suite', () => {
  beforeEach(() => mock.mockClear())
  beforeEach(() => render())
})
describe('setup in the same expression', () => {
  beforeEach(() => {
    render() && mock.mockClear()
  })
})
describe('concise setup in the same expression', () => {
  beforeEach(() => render() && mock.mockClear())
})
it('allows per-mock cleanup in tests', () => {
  mock.mockClear()
  mock.mockReset()
  mock.mockRestore()
})
afterEach(() => {
  const helper = () => mock.mockClear()
  helper()
})
function render() {}
`

const consoleFixture = `import { beforeEach, it, vi as vitest } from 'vitest'
import * as Vitest from 'vitest'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn')
})

it('reports every globally spied console method', () => {
  vi.spyOn(console, 'log')
  vi.spyOn(console, 'info')
  vi.spyOn(console, 'debug')
  vitest.spyOn(globalThis.console, 'error')
  Vitest.vi.spyOn(window.console, 'warn')
})

it('allows unspied methods, vi.mocked, and local consoles', () => {
  vi.spyOn(console, 'table')
  vi.mocked(console.error).mockImplementation(() => {})
  const local = { console: { error() {} } }
  vi.spyOn(local.console, 'error')
  const spy = { spyOn() {} }
  spy.spyOn(console, 'error')
})

it('allows a shadowed console', () => {
  const console = { error() {} }
  vi.spyOn(console, 'error')
})
`

const fetchFixture = `import { beforeEach, it, vi as vitest } from 'vitest'
import * as Vitest from 'vitest'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  vi.spyOn(globalThis, 'fetch')
})

it('reports every way of replacing the shared fetch mock', () => {
  vitest.stubGlobal(\`fetch\`, vi.fn())
  Vitest.vi.spyOn(window, 'fetch')
  globalThis.fetch = vi.fn()
  window.fetch = vi.fn()
  global.fetch = vi.fn()
  fetch = vi.fn()
})

it('allows configuring the shared mock and other globals', () => {
  vi.mocked(fetch).mockResolvedValue(new Response('ok'))
  vi.stubGlobal('location', undefined)
  vi.spyOn(globalThis, 'setTimeout')
  const client = { fetch() {} }
  client.fetch = vi.fn()
  vi.spyOn(client, 'fetch')
})

it('allows a shadowed global owner', () => {
  const window = { fetch() {} }
  window.fetch = vi.fn()
  vi.spyOn(window, 'fetch')
})

it('allows assigning a local named fetch', () => {
  let fetch = () => undefined
  fetch = () => undefined
  void fetch
})
`

const mockedInExpectFixture = `import { expect, it, vi } from 'vitest'
import * as Vitest from 'vitest'

const store = { save: vi.fn() }

it('reports vi.mocked as the direct subject of expect', () => {
  expect(vi.mocked(store.save)).toHaveBeenCalled()
  expect(vi.mocked(console.warn)).not.toHaveBeenCalled()
  expect.soft(Vitest.vi.mocked(store.save)).toHaveBeenCalledOnce()
  expect(vi.mocked(store).save).toHaveBeenCalled()
})

it('allows vi.mocked where its type is needed', () => {
  expect(vi.mocked(store.save).mock.calls).toEqual([])
  expect(vi.mocked(store).save.mock.calls).toEqual([])
  expect(store.save).toHaveBeenCalled()
  vi.mocked(store.save).mockReturnValue(undefined)
  expect([vi.mocked(store.save)]).toHaveLength(1)
})

it('reports a destructured test-context expect', ({ expect }) => {
  expect(vi.mocked(store.save)).toHaveBeenCalled()
})

it('allows a local expect that is not Vitest', () => {
  const expect = (value: unknown) => value
  expect(vi.mocked(store.save))
})
`

const mockedInExpectAutofixFixture = `import { expect, it, vi } from 'vitest'

const store = { save: vi.fn() }
const active: typeof store | undefined = undefined
const holder: { store: typeof store } | undefined = undefined
const fallback = { save: vi.fn() }

it('passes each subject to expect without vi.mocked', () => {
  expect(vi.mocked(store.save)).toHaveBeenCalled()
  expect(vi.mocked(store).save).toHaveBeenCalled()
  expect(vi.mocked(active ?? fallback)).toBe(fallback)
  expect(vi.mocked(active ?? fallback).save).toHaveBeenCalled()
  expect(vi.mocked(holder?.store).save).toHaveBeenCalled()
  expect(vi.mocked(holder?.store!).save).toHaveBeenCalled()
  expect(vi.mocked((store.save, fallback.save))).toBe(fallback.save)
  expect(vi.mocked(store.save).mock.calls).toEqual([])
})
`

const mockedInExpectAutofixed = `import { expect, it, vi } from 'vitest'

const store = { save: vi.fn() }
const active: typeof store | undefined = undefined
const holder: { store: typeof store } | undefined = undefined
const fallback = { save: vi.fn() }

it('passes each subject to expect without vi.mocked', () => {
  expect(store.save).toHaveBeenCalled()
  expect(store.save).toHaveBeenCalled()
  expect(active ?? fallback).toBe(fallback)
  expect((active ?? fallback).save).toHaveBeenCalled()
  expect((holder?.store).save).toHaveBeenCalled()
  expect((holder?.store!).save).toHaveBeenCalled()
  expect((store.save, fallback.save)).toBe(fallback.save)
  expect(vi.mocked(store.save).mock.calls).toEqual([])
})
`

function expectReportsAt(
  output: string,
  lines: readonly number[],
  file = 'invalid.test.ts',
) {
  const plainOutput = stripVTControlCharacters(output)
  for (const line of lines) {
    expect(plainOutput).toContain(`${file}:${line}:`)
  }
}

describe('Vitest cleanup rules', () => {
  let workDir: string
  let output: string
  let autofixed: string

  beforeAll(() => {
    workDir = mkdtempSync(path.join(tmpdir(), 'comfy-vitest-cleanup-'))
    writeFileSync(path.join(workDir, 'invalid.test.ts'), invalidFixture)
    writeFileSync(path.join(workDir, 'console.test.ts'), consoleFixture)
    writeFileSync(
      path.join(workDir, 'mocked-in-expect.test.ts'),
      mockedInExpectFixture,
    )
    writeFileSync(path.join(workDir, 'fetch.test.ts'), fetchFixture)
    writeFileSync(
      path.join(workDir, 'mocked-in-expect-autofix.test.ts'),
      mockedInExpectAutofixFixture,
    )
    writeFileSync(path.join(workDir, 'litegraph.test.ts'), liteGraphFixture)
    writeFileSync(
      path.join(workDir, 'mock-instance.test.ts'),
      mockInstanceFixture,
    )
    writeFileSync(path.join(workDir, 'unrelated.test.ts'), unrelatedFixture)
    writeFileSync(path.join(workDir, 'playwright.spec.ts'), invalidFixture)
    writeFileSync(
      path.join(workDir, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [pluginPath],
        overrides: [
          {
            files: ['**/*.test.ts'],
            rules: {
              'comfy/no-mocked-in-expect': 'warn',
              'comfy/no-module-scope-vitest-mocks': 'warn',
              'comfy/no-persistent-litegraph-registration': 'warn',
              'comfy/no-redundant-console-spy': 'warn',
              'comfy/no-redundant-fetch-stub': 'warn',
              'comfy/no-redundant-litegraph-cleanup': 'warn',
              'comfy/no-redundant-vitest-cleanup': 'warn',
            },
          },
        ],
      }),
    )

    output = execFileSync(
      process.execPath,
      [
        oxlintEntry,
        '--config',
        path.join(workDir, '.oxlintrc.json'),
        'invalid.test.ts',
        'console.test.ts',
        'mocked-in-expect.test.ts',
        'fetch.test.ts',
        'litegraph.test.ts',
        'mock-instance.test.ts',
        'unrelated.test.ts',
        'playwright.spec.ts',
      ],
      {
        cwd: workDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
      },
    )

    execFileSync(
      process.execPath,
      [
        oxlintEntry,
        '--config',
        path.join(workDir, '.oxlintrc.json'),
        '--fix',
        'mocked-in-expect-autofix.test.ts',
      ],
      { cwd: workDir, stdio: 'ignore', timeout: 30_000 },
    )
    autofixed = readFileSync(
      path.join(workDir, 'mocked-in-expect-autofix.test.ts'),
      'utf8',
    )
  })

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true })
  })

  it('reports every suite-wide cleanup API in Vitest hooks', () => {
    for (const method of [
      'clearAllMocks',
      'resetAllMocks',
      'restoreAllMocks',
      'unstubAllEnvs',
      'unstubAllGlobals',
    ]) {
      const reports = output.match(
        new RegExp(`vi\\.${method}\\(\\) is redundant`, 'g'),
      )
      expect(reports?.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('reports timer cleanup in afterEach but allows setup and afterAll cleanup', () => {
    expectReportsAt(output, [145, 146])
    const plainOutput = stripVTControlCharacters(output)
    expect(plainOutput).not.toContain('invalid.test.ts:141:')
    expect(plainOutput).not.toContain('invalid.test.ts:142:')
    expect(plainOutput).not.toContain('invalid.test.ts:152:')
    expect(plainOutput).not.toContain('invalid.test.ts:153:')
  })

  it('handles aliases, namespaces, concise callbacks, and nested control flow', () => {
    expectReportsAt(
      output,
      [
        13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 36, 40,
        43, 47, 51, 52, 130, 134, 135,
      ],
    )
  })

  it('reports stubs and spies installed at module scope or in beforeAll', () => {
    expectReportsAt(output, [73, 74, 75, 76, 77, 80, 131, 136, 137, 138])
  })

  it('reports per-mock cleanup in hooks unless beforeEach setup ran first', () => {
    expect(output.match(/resets and restores every mock/g)).toHaveLength(8)
    expectReportsAt(
      output,
      [6, 8, 10, 13, 14, 20, 23, 56],
      'mock-instance.test.ts',
    )
  })

  it('reports persistent LiteGraph registrations and redundant cleanup', () => {
    expect(
      output.match(/Register LiteGraph node types in beforeEach or a test/g),
    ).toHaveLength(15)
    expect(
      output.match(/LiteGraph\.unregisterNodeType\(\) is redundant/g),
    ).toHaveLength(2)
    expect(
      output.match(/LiteGraph\.clearRegisteredTypes\(\) is redundant/g),
    ).toHaveLength(1)
  })

  it('reports re-spying globally spied console methods anywhere in a test file', () => {
    expectReportsAt(output, [5, 6, 10, 11, 12, 13, 14], 'console.test.ts')
    expect(
      stripVTControlCharacters(output).match(/console\.test\.ts:\d+:/g),
    ).toHaveLength(7)
  })

  it('reports replacing the shared fetch mock anywhere in a test file', () => {
    expectReportsAt(output, [5, 6, 10, 11, 12, 13, 14, 15], 'fetch.test.ts')
    expect(
      stripVTControlCharacters(output).match(/fetch\.test\.ts:\d+:/g),
    ).toHaveLength(8)
  })

  it('reports vi.mocked only as the direct subject of expect', () => {
    expectReportsAt(output, [7, 8, 9, 10, 22], 'mocked-in-expect.test.ts')
    expect(
      stripVTControlCharacters(output).match(
        /mocked-in-expect\.test\.ts:\d+:/g,
      ),
    ).toHaveLength(5)
  })

  it('fixes vi.mocked subjects and keeps the precedence of member chains', () => {
    expect(autofixed).toBe(mockedInExpectAutofixed)
  })

  it('ignores unrelated names, nested helpers, test bodies, and Playwright specs', () => {
    expect(output).not.toContain('unrelated.test.ts')
    expect(output).not.toContain('playwright.spec.ts')
  })
})
