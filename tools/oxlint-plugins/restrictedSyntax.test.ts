import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest'

import { noUnknownDoubleAssertion } from './restrictedSyntax'

interface Diagnostic {
  readonly code: string
  readonly filename: string
  readonly message: string
  readonly severity: string
  readonly labels: readonly { readonly span: { readonly line: number } }[]
}

const privateSigil = '#'

const probeDirs = {
  source: path.resolve('src/__restricted_syntax_probes__'),
  package: path.resolve('packages/__restricted_syntax_probes__'),
  app: path.resolve('apps/__restricted_syntax_probes__/src'),
  remote: path.resolve('src/platform/remote/__restricted_syntax_probes__'),
  selection: path.resolve('src/composables/graph/__restricted_syntax_probes__'),
  transform: path.resolve('src/renderer/core/__restricted_syntax_probes__'),
  schemas: path.resolve('src/schemas/__restricted_syntax_probes__'),
  fixtureData: path.resolve(
    'browser_tests/fixtures/data/__restricted_syntax_probes__',
  ),
  browserTests: path.resolve(
    'browser_tests/tests/__restricted_syntax_probes__',
  ),
}

const removedModuleFiles = [
  path.join(probeDirs.source, 'deprecated.ts'),
  path.join(probeDirs.source, 'deprecated.test.ts'),
  path.join(probeDirs.source, 'deprecated.stories.ts'),
  path.join(probeDirs.source, 'deprecated.vue'),
  path.join(probeDirs.app, 'deprecated.tsx'),
  path.join(probeDirs.schemas, 'deprecated.ts'),
  path.join(probeDirs.fixtureData, 'deprecated.ts'),
  path.join(probeDirs.browserTests, 'deprecated.spec.ts'),
]

const selectionWriteProbes = [
  ['selected-assignment.ts', 'group.selected = true'],
  ['selected-items-add.ts', 'canvas.selectedItems.add(group)'],
  ['selected-items-delete.ts', 'canvas.selectedItems.delete(group)'],
  ['selected-items-clear.ts', 'canvas.selectedItems.clear()'],
  ['selected-nodes-assignment.ts', 'canvas.selected_nodes[group.id] = group'],
  ['selected-nodes-delete.ts', 'delete canvas.selected_nodes[group.id]'],
  ['selection-store-apply.ts', 'useSelectionStore().apply(scope, command)'],
  ['computed-selected-assignment.ts', "canvas['selected'] = true"],
] as const

const transformWriteProbes = [
  ['transform-assignment.ts', "element.style.transform = 'scale(2)'"],
  ['translate-assignment.ts', "pane.value.style.translate = '4px 8px'"],
  ['computed-assignment.ts', "element.style['transform'] = 'none'"],
  ['set-property.ts', "element.style.setProperty('transform', 'scale(2)')"],
  ['style-object-assign.ts', 'Object.assign(element.style, nextStyle)'],
  [
    'style-literal-assign.ts',
    "Object.assign(element.style, { width: '4px', 'transform': 'none' })",
  ],
  [
    'style-spread-assign.ts',
    "Object.assign(element.style, { width: '4px', ...nextStyle })",
  ],
  [
    'script-setup.vue',
    `<script setup lang="ts">
element.style.scale = '2'
</script>`,
  ],
] as const

const probes = [
  {
    file: path.join(probeDirs.source, 'assertion.tsx'),
    source:
      'const asserted = value as Error & { code: string }\nvoid asserted\n',
  },
  {
    file: path.join(probeDirs.app, 'assertion.vue'),
    source: `<script setup lang="ts">
const asserted = value as Error
void asserted
</script>
`,
  },
  {
    file: path.join(probeDirs.source, 'ignored.test.ts'),
    source: `const asserted = value as Error
void asserted
`,
  },
  {
    file: path.join(probeDirs.source, 'doubleAssertion.test.ts'),
    source: `import { fromAny } from '@total-typescript/shoehorn'
interface Fixture { value: string; required: boolean }
const fixture = { value: 'ok' } as unknown as Fixture
const unresolved = value as unknown as Fixture
const text = 'as unknown as'
const single = value as Fixture
void fixture
void unresolved
void text
void single
`,
  },
  {
    file: path.join(probeDirs.source, 'aliasedDoubleAssertion.test.ts'),
    source: `import { fromAny as coerce } from '@total-typescript/shoehorn'
const fixture = value as unknown as Fixture
void fixture
`,
  },
  {
    file: path.join(probeDirs.source, 'typeOnlyDoubleAssertion.test.ts'),
    source: `import type { fromAny } from '@total-typescript/shoehorn'
export type Coercion = typeof fromAny
const fixture = value as unknown as Fixture
void fixture
`,
  },
  {
    file: path.join(probeDirs.source, 'missingHelper.test.ts'),
    source: `const fixture = value as unknown as Fixture
const other = anotherValue as unknown as OtherFixture
void fixture
void other
`,
  },
  {
    file: path.join(probeDirs.source, 'collidingHelpers.test.ts'),
    source: `const fromAny = 'occupied'
const fromAnyRuntime = 'also occupied'
const fixture = value as unknown as Fixture
void fromAny
void fromAnyRuntime
void fixture
`,
  },
  {
    file: path.join(probeDirs.source, 'helperImportedLater.test.ts'),
    source: `const fixture = value as unknown as Fixture
import { fromAny } from '@total-typescript/shoehorn'
void fixture
`,
  },
  {
    file: path.join(probeDirs.source, 'shadowedHelper.test.ts'),
    source: `import { fromAny } from '@total-typescript/shoehorn'
export function build(fromAny: string) {
  return value as unknown as Fixture
}
`,
  },
  {
    file: path.join(probeDirs.source, 'hoistedDoubleAssertion.test.ts'),
    source: `const mocks = vi.hoisted(() => ({ hoisted: value as unknown as Fixture }))
vi.mock('./module', () => ({ mocked: value as unknown as MockedFixture }))
const fixture = other as unknown as OtherFixture
void mocks
void fixture
`,
  },
  {
    file: path.join(probeDirs.source, 'doubleAssertion.ts'),
    source: `const fixture = value as unknown as Fixture
void fixture
`,
  },
  {
    file: path.join(probeDirs.source, 'computed.ts'),
    source: `const measured = computed(() => element.getBoundingClientRect())
const styled = computed(() => window.getComputedStyle(element))
const selected = computed(() => element.querySelector('.item'))
const selectedAll = computed(() => element.querySelectorAll('.item'))
const nested = computed(() => () => element.getBoundingClientRect())
const outside = element.getBoundingClientRect()
const dynamic = computed(() => element['querySelector']('.item'))
const unrelated = other(() => element.querySelector('.item'))
void measured
void styled
void selected
void selectedAll
void nested
void outside
void dynamic
void unrelated
`,
  },
  {
    file: path.join(probeDirs.source, 'privateMembers.ts'),
    source: `class Example {
  ${privateSigil}value = 0
  ${privateSigil}read() { return this.${privateSigil}value }
}
void Example
`,
  },
  {
    file: path.join(probeDirs.source, 'mockMethodNames.ts'),
    source: `interface Cache {
  mockClear(): void
  mockReset: () => void
}
type Store = { mockRestore(): void }
class Fake {
  mockClear() {}
  mockReset = () => {}
}
const fake = { mockRestore() {}, 'mockClear': () => {}, mockReset }
const { mockReset: renamed } = source
const allowed = { reset() {}, mockFn: vi.fn() }
void (fake as Cache & Store)
void Fake
void renamed
void allowed
`,
  },
  {
    file: path.join(probeDirs.source, 'vitest.config.ts'),
    source:
      'export default { test: { mockReset: true, restoreMocks: true } }\n',
  },
  {
    file: path.join(probeDirs.source, 'computed.vue'),
    source: `<script setup lang="ts">
computed(() => element.getBoundingClientRect())
</script>
`,
  },
  ...selectionWriteProbes.map(([file, source]) => ({
    file: path.join(probeDirs.selection, file),
    source: `${source}\n`,
  })),
  ...transformWriteProbes.map(([file, source]) => ({
    file: path.join(probeDirs.transform, file),
    source: `${source}\n`,
  })),
  {
    file: path.join(probeDirs.transform, 'allowed-style-writes.ts'),
    source: `element.style.width = '4px'
element.style.setProperty('--offset', '4px')
void element.style.transform
Object.assign(target, element.style)
Object.assign(element.style, { opacity: '0', 'width': '4px' })
setTransform('scale(2)')
`,
  },
  {
    file: path.join(probeDirs.source, 'transform-outside-canvas.ts'),
    source: "element.style.transform = 'scale(2)'\n",
  },
  {
    file: path.join(probeDirs.selection, 'allowed-selection-access.ts'),
    source: `void group.selected
void canvas.selectedItems.has(group)
void canvas.selected_nodes[group.id]
canvas[selected] = value
`,
  },
  ...removedModuleFiles.map((file) => {
    const source = `import type { JobId } from '@/schemas/apiSchema'
export { TaskOutput } from '@/schemas/apiSchema'
export * from '@/schemas/apiSchema'
`
    return {
      file,
      source: file.endsWith('.vue')
        ? `<script lang="ts">\n${source}</script>\n`
        : source,
    }
  }),
  {
    file: path.join(probeDirs.source, 'generated.ts'),
    source: `export type { GetI18nResponse } from '@comfyorg/ingest-types'
`,
  },
  {
    file: path.join(probeDirs.source, 'misplaced.spec.ts'),
    source: "test('misplaced', () => {})\n",
  },
  {
    file: path.join(probeDirs.source, 'primevue.ts'),
    source: `import Button from 'primevue/button'
import { useToast } from 'primevue'
import { definePreset } from '@primevue/themes'
import prime from 'primevue-lookalike'
export { default as Select } from 'primevue/select'
export * from '@primevue/forms'
const lazy = () => import('primevue/skeleton')
const templated = () => import(\`primevue/dialog\`)
void [Button, useToast, definePreset, prime, lazy, templated]
`,
  },
  {
    file: path.join(probeDirs.source, 'primevue.vue'),
    source: `<script setup lang="ts">
import Skeleton from 'primevue/skeleton'
void Skeleton
</script>
`,
  },
  {
    file: path.join(probeDirs.source, 'arrayCopy.ts'),
    source: `const items = [1, 2]
items.toReversed()
items.toSorted()
items.toSpliced(0, 1)
items.with(0, 1)
items['toSorted']()
items[\`toSorted\`]()
items?.with(0, 1)
new Uint8Array(1).toSorted()
const fn = items.toSorted
const method = 'map' as const
items[method]()
items.sort()
void fn
items.findLast((item) => item > 1)
items.findLastIndex((item) => item > 1)
`,
  },
  ...['arrayPackage.ts', 'arrayPackage.tsx', 'arrayPackage.test.ts'].map(
    (name) => ({
      file: path.join(probeDirs.package, 'src', name),
      source: `const items = [1, 2]
items.findLastIndex((item) => item > 1)
`,
    }),
  ),
  {
    file: path.join(probeDirs.source, 'arrayCopy.vue'),
    source: `<script setup lang="ts">
const items = [1, 2].toSorted()
void items
</script>
`,
  },
  {
    file: path.join(probeDirs.source, 'arrayCopy.test.ts'),
    source: `const items = [1, 2]
items.toReversed()
items['toSorted']()
items.findLastIndex((item) => item > 1)
`,
  },
  {
    file: path.join(probeDirs.remote, 'remote.ts'),
    source: `import { z } from 'zod'
const asserted = <Error>value
void z
void asserted
`,
  },
  {
    file: path.join(probeDirs.remote, 'ignored.test.ts'),
    source: "import { z } from 'zod'\nvoid z\n",
  },
  {
    file: path.join(probeDirs.schemas, 'responseSchema.ts'),
    source: `import { z } from 'zod'
export { ZodError } from 'zod'
export * from 'zod'
void z
`,
  },
  {
    file: path.join(probeDirs.schemas, 'ignored.test.ts'),
    source: "import { z } from 'zod'\nvoid z\n",
  },
  {
    file: path.join(probeDirs.fixtureData, 'playwright.ts'),
    source: "import { expect } from '@playwright/test'\nvoid expect\n",
  },
  {
    file: path.join(probeDirs.browserTests, 'misplaced.test.ts'),
    source: "test('misplaced', () => {})\n",
  },
  {
    file: path.join(probeDirs.browserTests, 'allowed.spec.ts'),
    source: `const fixture = value as unknown as Fixture
void fixture
test('allowed', () => {})
`,
  },
  {
    file: path.join(probeDirs.browserTests, 'anotherAllowed.spec.ts'),
    source: "test('allowed', () => {})\n",
  },
  {
    file: path.join(probeDirs.source, 'disabled.test.ts'),
    source: `it.skipIf(true)('a', () => {})
describe.runIf(false)('b', () => {})
test.skipIf(1).sequential('c', () => {})
suite.runIf(0)('d', () => {})
it.skipIf(false)('e', () => {})
it.runIf(true)('f', () => {})
it.skipIf(runtime)('g', () => {})
other.skipIf(true)('h', () => {})
`,
  },
]

function hasStringProperty(value: object, property: keyof Diagnostic): boolean {
  if (!(property in value)) return false
  return typeof Reflect.get(value, property) === 'string'
}

function isDiagnostic(value: unknown): value is Diagnostic {
  if (typeof value !== 'object' || value === null) return false
  if (!('labels' in value) || !Array.isArray(value.labels)) return false
  return (['code', 'filename', 'message', 'severity'] as const).every(
    (property) => hasStringProperty(value, property),
  )
}

function locations(diagnostics: readonly Diagnostic[]) {
  return diagnostics
    .map(({ filename, labels }) => [
      path.basename(filename),
      labels[0]?.span.line,
    ])
    .toSorted(([fileA, lineA], [fileB, lineB]) =>
      fileA === fileB ? Number(lineA) - Number(lineB) : fileA < fileB ? -1 : 1,
    )
}

function parseDiagnostics(output: string): Diagnostic[] {
  const report: unknown = JSON.parse(output)
  if (
    typeof report !== 'object' ||
    report === null ||
    !('diagnostics' in report) ||
    !Array.isArray(report.diagnostics)
  ) {
    throw new Error('Oxlint returned an invalid JSON report')
  }
  const ruleDiagnostics = report.diagnostics.filter(isRuleDiagnostic)
  if (!ruleDiagnostics.every(isDiagnostic)) {
    throw new Error('Oxlint returned diagnostics in an unexpected shape')
  }
  return ruleDiagnostics
}

// The suppressions-file summary ("new violations not covered...") has no rule code.
function isRuleDiagnostic(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'code' in value
}

function fixProbe(file: string): number | null {
  const result = spawnSync(
    process.execPath,
    [
      path.resolve('node_modules/oxlint/bin/oxlint'),
      '--fix',
      '--config',
      path.resolve('.oxlintrc.json'),
      file,
    ],
    { encoding: 'utf8', windowsHide: true },
  )
  if (result.error) throw result.error
  return result.status
}

describe('restricted syntax rules', () => {
  let findings: Diagnostic[]

  beforeAll(() => {
    for (const { file, source } of probes) {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, source)
    }

    const result = spawnSync(
      process.execPath,
      [
        path.resolve('node_modules/oxlint/bin/oxlint'),
        '--format=json',
        '--config',
        path.resolve('.oxlintrc.json'),
        ...Object.values(probeDirs),
      ],
      { encoding: 'utf8', windowsHide: true },
    )
    if (result.error) throw result.error
    if (!result.stdout.trim()) {
      throw new Error(
        `Oxlint produced no JSON report (status ${result.status}): ${result.stderr}`,
      )
    }
    findings = parseDiagnostics(result.stdout)
  })

  afterAll(() => {
    for (const dir of Object.values(probeDirs)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function findingsFor(rule: string) {
    return findings.filter(({ code }) => code === `comfy(${rule})`)
  }

  it('preserves Error assertion scope across source and remote files', () => {
    const assertionFindings = findingsFor('no-unsafe-error-assertion')
    expect(assertionFindings).toHaveLength(3)
    expect(
      assertionFindings.every(({ severity }) => severity === 'error'),
    ).toBe(true)
    expect(
      assertionFindings.some(({ filename }) =>
        filename.replaceAll('\\', '/').includes('apps/'),
      ),
    ).toBe(true)
    expect(
      assertionFindings.some(({ filename }) => filename.endsWith('.test.ts')),
    ).toBe(false)
    expect(new Set(assertionFindings.map(({ message }) => message))).toEqual(
      new Set([
        'Do not use Error type assertions. Use `instanceof Error` narrowing or `toError()` from @/utils/errorUtil instead. See issue #11429.',
      ]),
    )
  })

  it('rejects unknown double assertions', () => {
    const doubleAssertionFindings = findingsFor('no-unknown-double-assertion')
    expect(doubleAssertionFindings).toHaveLength(14)
    expect(
      doubleAssertionFindings.every(({ severity }) => severity === 'error'),
    ).toBe(true)
    expect(
      doubleAssertionFindings.some(({ filename }) =>
        filename.endsWith('doubleAssertion.ts'),
      ),
    ).toBe(true)
    expect(
      doubleAssertionFindings.some(({ filename }) =>
        filename.endsWith('allowed.spec.ts'),
      ),
    ).toBe(true)
  })

  it.for([
    {
      filename: 'doubleAssertion.test.ts',
      status: 0,
      expectedLines: [
        "const fixture = fromAny<Fixture, unknown>({ value: 'ok' })",
        'const unresolved = fromAny<Fixture, unknown>(value)',
      ],
    },
    {
      filename: 'aliasedDoubleAssertion.test.ts',
      status: 0,
      expectedLines: ['const fixture = coerce<Fixture, unknown>(value)'],
    },
    {
      filename: 'missingHelper.test.ts',
      status: 1,
      expectedLines: [
        "import { fromAny } from '@total-typescript/shoehorn'",
        'const fixture = fromAny<Fixture, unknown>(value)',
        'const other = fromAny<OtherFixture, unknown>(anotherValue)',
      ],
    },
    {
      filename: 'typeOnlyDoubleAssertion.test.ts',
      status: 0,
      expectedLines: [
        "import { fromAny as fromAnyRuntime } from '@total-typescript/shoehorn'",
        'const fixture = fromAnyRuntime<Fixture, unknown>(value)',
      ],
    },
    {
      filename: 'collidingHelpers.test.ts',
      status: 0,
      expectedLines: [
        "import { fromAny as fromAnyRuntime2 } from '@total-typescript/shoehorn'",
        'const fixture = fromAnyRuntime2<Fixture, unknown>(value)',
      ],
    },
    {
      filename: 'helperImportedLater.test.ts',
      status: 0,
      expectedLines: ['const fixture = fromAny<Fixture, unknown>(value)'],
    },
    {
      filename: 'shadowedHelper.test.ts',
      status: 1,
      expectedLines: ['return value as unknown as Fixture'],
    },
    {
      filename: 'hoistedDoubleAssertion.test.ts',
      status: 1,
      expectedLines: [
        "import { fromAny } from '@total-typescript/shoehorn'",
        'hoisted: value as unknown as Fixture',
        'mocked: value as unknown as MockedFixture',
        'const fixture = fromAny<OtherFixture, unknown>(other)',
      ],
    },
  ])(
    'fixes double assertions in $filename',
    ({ filename, status, expectedLines }) => {
      const file = path.join(probeDirs.source, filename)
      const probe = probes.find((probe) => probe.file === file)
      assert.isDefined(probe)
      writeFileSync(file, probe.source)

      expect(fixProbe(file)).toBe(status)
      expect(readFileSync(file, 'utf8').split('\n')).toEqual(
        expect.arrayContaining(
          expectedLines.map((line) => expect.stringContaining(line)),
        ),
      )
    },
  )

  it('does not autofix browser tests with Windows path separators', () => {
    let reports = 0
    let fixes = 0
    const visitors = noUnknownDoubleAssertion.create({
      filename: 'C:\\repo\\browser_tests\\workflow.spec.ts',
      sourceCode: {
        getAncestors: () => [],
        getScope: () => ({ set: new Map(), upper: null }),
        getText: () => 'value',
      },
      report: ({ fix }) => {
        reports++
        if (fix) fixes++
      },
    })
    const inner = Object.freeze({
      type: 'TSAsExpression',
      expression: { type: 'Identifier' },
      typeAnnotation: { type: 'TSUnknownKeyword' },
    })
    visitors.Program({ type: 'Program' })
    visitors.TSAsExpression({
      type: 'TSAsExpression',
      expression: inner,
      typeAnnotation: { type: 'TSTypeReference' },
    })
    visitors['Program:exit']()

    expect({ reports, fixes }).toEqual({ reports: 1, fixes: 0 })
  })

  it('reports only static DOM access nested inside computed calls', () => {
    const computedFindings = findingsFor('no-dom-in-computed')
    expect(computedFindings).toHaveLength(6)
    expect(
      computedFindings.every(({ severity }) => severity === 'warning'),
    ).toBe(true)
    expect(
      computedFindings.filter(({ message }) =>
        message.startsWith('Do not measure the DOM'),
      ),
    ).toHaveLength(3)
    expect(new Set(computedFindings.map(({ message }) => message))).toEqual(
      new Set([
        'Do not measure the DOM inside a computed - every recompute becomes a layout read. Derive from a store instead. See docs/guidance/state-and-effects.md.',
        'Do not inspect the DOM inside a computed. Derive from a store instead. See docs/guidance/state-and-effects.md.',
      ]),
    )
  })

  it('rejects JavaScript hard-private class members', () => {
    const privateMemberFindings = findingsFor('no-js-private-class-members')
    expect(privateMemberFindings).toHaveLength(2)
    expect(
      privateMemberFindings.every(({ severity }) => severity === 'error'),
    ).toBe(true)
    expect(
      new Set(privateMemberFindings.map(({ message }) => message)),
    ).toEqual(
      new Set([
        'Do not use JavaScript hard-private class members. Use TypeScript private members instead.',
      ]),
    )
  })

  it('rejects members named after Vitest mock cleanup methods outside Vite configs', () => {
    const mockNameFindings = findingsFor('no-vitest-mock-method-names')
    expect(
      mockNameFindings.map(({ filename, labels }) => [
        path.basename(filename),
        labels[0].span.line,
      ]),
    ).toEqual([
      ['mockMethodNames.ts', 2],
      ['mockMethodNames.ts', 3],
      ['mockMethodNames.ts', 5],
      ['mockMethodNames.ts', 7],
      ['mockMethodNames.ts', 8],
      ['mockMethodNames.ts', 10],
      ['mockMethodNames.ts', 10],
      ['mockMethodNames.ts', 10],
    ])
    expect(mockNameFindings.every(({ severity }) => severity === 'error')).toBe(
      true,
    )
  })

  it('rejects direct canvas selection writes', () => {
    const selectionFindings = findingsFor('no-direct-selection-write')
    expect(
      selectionFindings.map(({ filename }) => path.basename(filename)).sort(),
    ).toEqual(selectionWriteProbes.map(([file]) => file).sort())
    expect(
      selectionFindings.every(({ severity }) => severity === 'error'),
    ).toBe(true)
    expect(new Set(selectionFindings.map(({ message }) => message))).toEqual(
      new Set([
        'Route canvas selection changes through LGraphCanvas selection APIs.',
      ]),
    )
  })

  it('rejects direct transform writes in graph canvas code', () => {
    const transformFindings = findingsFor('no-direct-transform-write')
    expect(transformFindings).toHaveLength(transformWriteProbes.length)
    expect(
      transformFindings.map(({ filename }) => path.basename(filename)),
    ).toEqual(
      expect.arrayContaining(transformWriteProbes.map(([file]) => file)),
    )
    expect(
      transformFindings.every(({ severity }) => severity === 'error'),
    ).toBe(true)
    expect(new Set(transformFindings.map(({ message }) => message))).toEqual(
      new Set([
        'Do not write a transform straight to element.style on the graph canvas - Chrome recomposites the whole page on every change. Use useCompositedTransform from @/renderer/core/layout/transform/useCompositedTransform.',
      ]),
    )
  })

  it('preserves the remote Zod and browser test restrictions', () => {
    expect(findingsFor('no-new-zod-for-remote-api-types')).toEqual([
      expect.objectContaining({
        message:
          'Do not hand-write new Zod schemas for remote API types. Use generated types from packages/ingest-types (@comfyorg/ingest-types) instead. See docs/guidance/playwright.md "Typed API mocks".',
        severity: 'error',
      }),
    ])
    expect(findingsFor('no-playwright-imports-in-fixture-data')).toEqual([
      expect.objectContaining({
        message:
          'fixtures/data/ must contain only static data. No Playwright imports allowed.',
        severity: 'error',
      }),
    ])
    expect(findingsFor('no-unit-test-files-in-browser-tests')).toEqual([
      expect.objectContaining({
        message:
          '.test.ts files are not allowed in browser_tests/tests/; use .spec.ts instead',
        severity: 'error',
      }),
    ])
    expect(findingsFor('no-misplaced-spec-files')).toEqual([
      expect.objectContaining({
        message:
          '.spec.ts files are only allowed under browser_tests/tests/ or apps/*/e2e/',
        severity: 'error',
      }),
    ])
  })

  it.for(removedModuleFiles)(
    'rejects removed-module imports and re-exports in %s',
    (file) => {
      const diagnostics = findingsFor('no-deprecated-api-schema').filter(
        ({ filename }) => path.resolve(filename) === file,
      )
      expect(diagnostics.map(({ severity }) => severity)).toEqual([
        'error',
        'error',
        'error',
      ])
    },
  )

  it('rejects static PrimeVue imports, re-exports, and dynamic imports', () => {
    const primeVueFindings = findingsFor('no-primevue-imports')
    expect(locations(primeVueFindings)).toEqual([
      ['primevue.ts', 1],
      ['primevue.ts', 2],
      ['primevue.ts', 3],
      ['primevue.ts', 5],
      ['primevue.ts', 6],
      ['primevue.ts', 7],
      ['primevue.ts', 8],
      ['primevue.vue', 2],
    ])
    expect(primeVueFindings.every(({ severity }) => severity === 'error')).toBe(
      true,
    )
  })

  it('rejects statically named ES2023 array method calls outside unit tests', () => {
    const arrayFindings = findingsFor('no-es2023-array-method')
    expect(locations(arrayFindings)).toEqual([
      ['arrayCopy.ts', 2],
      ['arrayCopy.ts', 3],
      ['arrayCopy.ts', 4],
      ['arrayCopy.ts', 5],
      ['arrayCopy.ts', 6],
      ['arrayCopy.ts', 7],
      ['arrayCopy.ts', 8],
      ['arrayCopy.ts', 9],
      ['arrayCopy.ts', 15],
      ['arrayCopy.ts', 16],
      ['arrayCopy.vue', 2],
      ['arrayPackage.ts', 2],
      ['arrayPackage.tsx', 2],
    ])
    expect(arrayFindings.every(({ severity }) => severity === 'error')).toBe(
      true,
    )
  })

  it('rejects test declarations disabled by a literal condition', () => {
    const disabledFindings = findingsFor('no-statically-disabled-test')
    expect(locations(disabledFindings)).toEqual([
      ['disabled.test.ts', 1],
      ['disabled.test.ts', 2],
      ['disabled.test.ts', 3],
      ['disabled.test.ts', 4],
    ])
    expect(disabledFindings.every(({ severity }) => severity === 'error')).toBe(
      true,
    )
  })

  it('allows generated contracts', () => {
    expect(
      findings.filter(({ filename }) => filename.endsWith('generated.ts')),
    ).toEqual([])
  })

  it('keeps the server-response schema recommendation at warning severity', () => {
    const zodSchemaFindings = findingsFor('no-new-zod-server-response-schema')
    expect(zodSchemaFindings).toHaveLength(3)
    expect(
      zodSchemaFindings.every(({ severity }) => severity === 'warning'),
    ).toBe(true)
    expect(new Set(zodSchemaFindings.map(({ message }) => message))).toEqual(
      new Set([
        'Avoid introducing new hand-written zod schemas under src/schemas/ for server responses. Use generated types from @comfyorg/ingest-types instead. Only keep a hand-written schema if the ComfyUI webserver clearly diverges from the cloud ingest spec.',
      ]),
    )
  })
})
