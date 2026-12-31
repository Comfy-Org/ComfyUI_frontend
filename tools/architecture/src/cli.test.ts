import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, assert, describe, expect, it, vi } from 'vitest'

import { buildBoundaries } from './boundaries'
import { buildCatalog, importEdges, parseCodeowners } from './catalog'
import { formatReport, main, runArchitecture } from './cli'
import { loadArchitectureConfiguration } from './records'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true })
})

const record = {
  id: 'images',
  capability: 'Images',
  description: 'Image fixture',
  modules: [{ path: 'src/images/**' }, { path: 'src/imageView.vue' }],
  publicEntryPoints: ['src/images/index.ts'],
  characterizationScenarios: [
    { name: 'keeps its contract', checks: ['src/images/index.test.ts'] },
  ],
  adrs: [],
  compatibilityPromises: ['keeps its contract'],
  deepImports: 'enforced',
}

function createRepository(
  overrides: Record<string, unknown> = {},
  files: Record<string, string> = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'comfyui-architecture-'))
  roots.push(root)
  const contents: Record<string, string> = {
    CODEOWNERS: '/src/images/ @images-team\n/src/imageView.vue @ui-team\n',
    'src/images/index.ts': 'export const value = 1',
    'src/images/index.test.ts': 'export const check = true',
    'src/imageView.vue': '<template />',
    'docs/architecture/domains/records/images.domain.json': JSON.stringify({
      ...record,
      ...overrides,
    }),
    'docs/architecture/domains/exceptions.json': JSON.stringify({
      exceptions: [],
    }),
    ...files,
  }
  for (const [filename, text] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, filename)), { recursive: true })
    writeFileSync(join(root, filename), text)
  }
  return root
}

describe('loadArchitectureConfiguration', () => {
  it('generates boundaries when optional metadata is omitted', () => {
    const root = createRepository({
      characterizationScenarios: undefined,
      adrs: undefined,
      compatibilityPromises: undefined,
    })
    expect(runArchitecture(root, 'update')).toEqual({
      errors: [],
      warnings: [],
    })
    expect(runArchitecture(root, 'check')).toEqual({ errors: [], warnings: [] })
  })

  it.for([
    { characterizationScenarios: [{ name: '', checks: ['x'] }] },
    { characterizationScenarios: [{ name: 'contract', checks: [''] }] },
    { adrs: [''] },
    { compatibilityPromises: [''] },
    { publicExcludes: [''] },
  ])('rejects empty supplied metadata: %j', (overrides) => {
    expect(loadArchitectureConfiguration(createRepository(overrides)).ok).toBe(
      false,
    )
  })

  it('expands public directories without exposing support files, exclusions or nested domains', () => {
    const excluded = [
      'src/images/Button.test.ts',
      'src/images/Button.spec.tsx',
      'src/images/Button.stories.ts',
      'src/images/tests/helper.ts',
      'src/images/__tests__/helper.ts',
      'src/images/stories/helper.ts',
      'src/images/mocks/helper.ts',
      'src/images/__mocks__/helper.ts',
      'src/images/fixtures/helper.ts',
      'src/images/__fixtures__/helper.ts',
      'src/images/private/helper.ts',
      'src/images/internal/helper.ts',
      'src/images/usePrivate.ts',
      'src/images/helpers/private.ts',
      'src/images/viewer/Viewer.vue',
      'src/images/README.md',
    ]
    const root = createRepository(
      {
        publicEntryPoints: ['src/images/**', 'src/imageView.vue'],
        publicExcludes: ['src/images/usePrivate.ts', 'src/images/helpers/**'],
      },
      {
        ...Object.fromEntries(excluded.map((file) => [file, ''])),
        'src/images/toastStore.ts': '',
        'docs/architecture/domains/records/viewer.domain.json': JSON.stringify({
          ...record,
          id: 'viewer',
          modules: [{ path: 'src/images/viewer/**' }],
          publicEntryPoints: [],
        }),
      },
    )
    const configuration = loadValidConfiguration(root)
    const { zones } = buildBoundaries(
      configuration.records,
      configuration.claims,
    ).boundaries
    expect(zones.filter(({ name }) => name.endsWith('/public'))).toEqual([
      {
        name: 'images/public',
        patterns: [
          'src/images/index.ts',
          'src/images/toastStore.ts',
          'src/imageView.vue',
        ],
      },
    ])
  })

  it.for([
    {
      name: 'an unknown record field',
      overrides: { owners: ['@images-team'] },
      error: 'Unrecognized key: "owners"',
    },
    {
      name: 'a glob other than a trailing /**',
      overrides: { modules: [{ path: 'src/images/*.ts' }] },
      error: 'must be a file or a directory ending in /** under src/',
    },
    {
      name: 'a claim on all of src',
      overrides: { modules: [{ path: 'src/**' }] },
      error: 'must be a file or a directory ending in /** under src/',
    },
    {
      name: 'a package path outside the package src directory',
      overrides: {
        modules: [{ path: 'packages/widgets/vite.config.ts' }],
      },
      error: 'must be a file or a directory ending in /** under src/',
    },
    {
      name: 'a module path claimed twice',
      overrides: {
        modules: [...record.modules, { path: 'src/images/**' }],
      },
      error: 'src/images/** is claimed by more than one module',
    },
    {
      name: 'a missing characterization check',
      overrides: {
        characterizationScenarios: [
          { name: 'x', checks: ['src/gone.test.ts'] },
        ],
      },
      error: 'images references missing file src/gone.test.ts',
    },
    {
      name: 'a public entry point outside the domain',
      overrides: { publicEntryPoints: ['src/other.ts'] },
      error: 'public entry point is outside its modules',
    },
    {
      name: 'a stylesheet entry point outside the domain',
      overrides: { publicEntryPoints: ['src/other.css'] },
      error: 'public entry point is outside its modules',
    },
    {
      name: 'a missing public directory',
      overrides: { publicEntryPoints: ['src/gone/**'] },
      error: 'images references missing file src/gone/**',
    },
    {
      name: 'a public directory outside the domain',
      overrides: { publicEntryPoints: ['src/other/**'] },
      error: 'public entry point is outside its modules',
    },
  ])('rejects $name', ({ overrides, error }) => {
    const root = createRepository(overrides, {
      'src/other.ts': '',
      'src/other.css': '',
      'src/other/file.ts': '',
    })
    expect(loadArchitectureConfiguration(root)).toEqual({
      ok: false,
      errors: [expect.stringContaining(error)],
    })
  })

  it('accepts a public stylesheet within the domain modules', () => {
    const root = createRepository(
      { publicEntryPoints: ['src/images/style.css'] },
      { 'src/images/style.css': '' },
    )

    expect(loadArchitectureConfiguration(root).ok).toBe(true)
  })

  it('gives each unlisted test the domain of its sibling source file, or else of the longest file path its name extends', () => {
    const root = createRepository(
      {},
      {
        'src/imageView.test.ts': '',
        'src/imageView.compact.vue': '<template />',
        'src/imageView.compact.test.ts': '',
        'src/imageView.compact.cloud.test.ts': '',
        'src/imageView.unlisted.ts': '',
        'src/imageView.unlisted.test.ts': '',
        'src/imageViewer.test.ts': '',
        'docs/architecture/domains/records/compact.domain.json': JSON.stringify(
          {
            ...record,
            id: 'compact',
            modules: [{ path: 'src/imageView.compact.vue' }],
            publicEntryPoints: [],
          },
        ),
      },
    )
    const config = loadValidConfiguration(root)
    expect(
      Object.fromEntries(
        [...config.claims].map(([file, claim]) => [file, claim.record.id]),
      ),
    ).toEqual({
      'src/images/index.ts': 'images',
      'src/images/index.test.ts': 'images',
      'src/imageView.vue': 'images',
      'src/imageView.test.ts': 'images',
      'src/imageView.compact.vue': 'compact',
      'src/imageView.compact.test.ts': 'compact',
      'src/imageView.compact.cloud.test.ts': 'compact',
    })
  })

  it('collects every unreadable record and ledger instead of stopping at the first', () => {
    const root = createRepository(
      {},
      {
        'docs/architecture/domains/records/broken.domain.json': '{',
        'docs/architecture/domains/exceptions.json': '[]',
      },
    )
    expect(loadArchitectureConfiguration(root)).toEqual({
      ok: false,
      errors: [
        expect.stringContaining(
          'Could not parse docs/architecture/domains/records/broken.domain.json as JSON',
        ),
        expect.stringContaining(
          'docs/architecture/domains/exceptions.json is invalid',
        ),
      ],
    })
  })
})

describe('runArchitecture', () => {
  it('passes after update writes the boundaries config', () => {
    const root = createRepository()
    expect(runArchitecture(root, 'update')).toEqual({
      errors: [],
      warnings: [],
    })
    expect(runArchitecture(root, 'check')).toEqual({
      errors: [],
      warnings: [],
    })
  })

  it('formats the written boundaries config with oxfmt', () => {
    const root = createRepository()
    runArchitecture(root, 'update')
    expect(
      readFileSync(
        join(root, 'docs/architecture/domains/boundaries.json'),
        'utf8',
      ),
    ).toContain('"patterns": ["src/images/**", "src/imageView.vue"]')
  })

  it('warns about unclassified files and stale or redundant module paths without failing', () => {
    const images = 'docs/architecture/domains/records/images.domain.json'
    const viewer = 'docs/architecture/domains/records/viewer.domain.json'
    const root = createRepository(
      {
        modules: [
          ...record.modules,
          { path: 'src/gone/**' },
          { path: 'src/images/extra/**' },
          { path: 'src/images/hidden/a.ts' },
          { path: 'src/images/view.wide.ts' },
          { path: 'src/images/view.cloud.test.ts' },
        ],
      },
      {
        'src/images/view.ts': '',
        'src/images/view.test.ts': '',
        'src/images/view.cloud.test.ts': '',
        'src/images/view.wide.ts': '',
        'src/images/view.wide.cloud.test.ts': '',
        'src/brandNew.ts': '',
        'src/images/extra/a.ts': '',
        'src/images/hidden/a.ts': '',
        [viewer]: JSON.stringify({
          ...record,
          id: 'viewer',
          modules: [
            { path: 'src/images/hidden/**' },
            { path: 'src/images/view.ts' },
            { path: 'src/images/view.test.ts' },
          ],
          publicEntryPoints: [],
        }),
      },
    )
    runArchitecture(root, 'update')
    expect(runArchitecture(root, 'check')).toEqual({
      errors: [],
      warnings: [
        {
          message: expect.stringContaining(
            'images path matches no source files: src/gone/**',
          ),
          file: images,
        },
        {
          message: expect.stringContaining(
            'viewer path claims no source files because more specific paths claim all of them: src/images/hidden/**',
          ),
          file: viewer,
        },
        {
          message: expect.stringContaining(
            'images path repeats the domain of the enclosing src/images/**: src/images/extra/**',
          ),
          file: images,
        },
        {
          message: expect.stringContaining(
            'viewer path repeats the domain of its subject src/images/view.ts: src/images/view.test.ts',
          ),
          file: viewer,
        },
        {
          message: expect.stringContaining(
            'src/brandNew.ts is not claimed by any domain',
          ),
          file: 'src/brandNew.ts',
        },
      ],
    })
  })

  it('reports invalid records as errors instead of throwing', () => {
    const root = createRepository({
      characterizationScenarios: [{ name: 'x', checks: ['src/gone.test.ts'] }],
    })
    expect(runArchitecture(root, 'check')).toEqual({
      errors: ['images references missing file src/gone.test.ts'],
      warnings: [],
    })
  })

  it('reports a boundaries config that no longer matches the records', () => {
    const root = createRepository()
    runArchitecture(root, 'update')
    writeFileSync(
      join(root, 'docs/architecture/domains/records/images.domain.json'),
      JSON.stringify({ ...record, deepImports: 'inventory' }),
    )
    expect(runArchitecture(root, 'check').errors).toEqual([
      'docs/architecture/domains/boundaries.json is out of date; run pnpm architecture:update',
    ])
  })

  it('reports a suppression missing from the ledger', () => {
    const root = createRepository(
      {},
      {
        'src/legacy.ts':
          '// fallow-ignore-next-line boundary-violation\nimport "./images/internal"',
      },
    )
    runArchitecture(root, 'update')
    expect(runArchitecture(root, 'check').errors).toEqual([
      expect.stringContaining(
        'anonymous-suppression:src/legacy.ts:boundary-violation#1 is a new architecture suppression',
      ),
    ])
  })
})

describe('main', () => {
  function runMain(args: string[], root: string) {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const exitCode = main(args, root)
    const output = stderr.mock.calls.map(([text]) => String(text)).join('')
    const summary = stdout.mock.calls.map(([text]) => String(text)).join('')
    stderr.mockRestore()
    stdout.mockRestore()
    return { exitCode, output, summary }
  }

  it.for([
    { name: 'no mode', args: [], error: 'Pass exactly one of' },
    {
      name: 'two modes',
      args: ['--check', '--update'],
      error: 'Pass exactly one of',
    },
    {
      name: 'an unknown option',
      args: ['--chek'],
      error: "Could not parse arguments: Unknown option '--chek'",
    },
    {
      name: 'an empty --report path',
      args: ['--check', '--report='],
      error: '--report requires a file path',
    },
  ])('reports $name as an error', ({ args, error }) => {
    const { exitCode, output } = runMain(args, createRepository())
    expect(exitCode).toBe(1)
    expect(output).toContain(error)
  })

  it('reports a repository without architecture files as errors', () => {
    const root = mkdtempSync(join(tmpdir(), 'comfyui-architecture-'))
    roots.push(root)
    const { exitCode, output } = runMain(['--check'], root)
    expect(exitCode).toBe(1)
    expect(output).toContain('Could not list docs/architecture/domains/records')
    expect(output).toContain('Could not list src')
  })

  it('writes the Markdown report to an absolute --report path and still passes on warnings', () => {
    const root = createRepository({}, { 'src/brandNew.ts': '' })
    runArchitecture(root, 'update')
    const reportDirectory = mkdtempSync(join(tmpdir(), 'architecture-report-'))
    roots.push(reportDirectory)
    const reportFile = join(reportDirectory, 'report.md')
    const { exitCode, summary } = runMain(
      ['--check', '--report', reportFile],
      root,
    )
    expect(exitCode).toBe(0)
    expect(summary).toBe('Architecture check passed with 1 warning(s)\n')
    expect(readFileSync(reportFile, 'utf8')).toContain(
      '- src/brandNew.ts is not claimed by any domain',
    )
  })

  it('writes the errors to --report when the check fails', () => {
    const root = createRepository({
      characterizationScenarios: [{ name: 'x', checks: ['src/gone.test.ts'] }],
    })
    const reportDirectory = mkdtempSync(join(tmpdir(), 'architecture-report-'))
    roots.push(reportDirectory)
    const reportFile = join(reportDirectory, 'report.md')
    const { exitCode } = runMain(['--check', '--report', reportFile], root)
    expect(exitCode).toBe(1)
    expect(readFileSync(reportFile, 'utf8')).toBe(
      '### Errors (1)\n\n- images references missing file src/gone.test.ts\n',
    )
  })

  it('fails when --report cannot be written, even if the check passes', () => {
    const root = createRepository()
    runArchitecture(root, 'update')
    const { exitCode, output } = runMain(
      ['--check', '--report', join(root, 'missing/report.md')],
      root,
    )
    expect(exitCode).toBe(1)
    expect(output).toContain('Could not write')
  })
})

describe('formatReport', () => {
  const report = {
    errors: ['records/a.json is invalid:\n  id: 100% wrong'],
    warnings: [{ message: 'src/new.ts is unclaimed', file: 'src/new.ts' }],
  }

  it('lists warnings and errors as plain text', () => {
    expect(formatReport(report, 'text')).toBe(
      'Warnings (1):\n- src/new.ts is unclaimed\nErrors (1):\n- records/a.json is invalid:\n  id: 100% wrong\n',
    )
  })

  it('escapes commas and colons in an annotation file property', () => {
    expect(
      formatReport(
        {
          errors: [],
          warnings: [{ message: 'unclaimed', file: 'src/a,b:c%.ts' }],
        },
        'github',
      ),
    ).toBe('::warning file=src/a%2Cb%3Ac%25.ts,title=Architecture::unclaimed\n')
  })

  it('emits one escaped GitHub Actions annotation per finding', () => {
    expect(formatReport(report, 'github')).toBe(
      '::warning file=src/new.ts,title=Architecture::src/new.ts is unclaimed\n' +
        '::error title=Architecture::records/a.json is invalid:%0A  id: 100%25 wrong\n',
    )
  })

  it('renders errors and warnings as Markdown lists', () => {
    expect(formatReport(report, 'markdown')).toBe(
      '### Errors (1)\n\n- records/a.json is invalid:\n    id: 100% wrong\n\n' +
        '### Warnings (1)\n\n- src/new.ts is unclaimed\n',
    )
  })

  it.for([
    { count: 50, lastLine: '- src/file49.ts is unclaimed' },
    { count: 51, lastLine: '- …and 1 more' },
  ])('lists at most 50 of $count findings', ({ count, lastLine }) => {
    const warnings = Array.from({ length: count }, (_, i) => ({
      message: `src/file${i}.ts is unclaimed`,
      file: `src/file${i}.ts`,
    }))
    const lines = formatReport({ errors: [], warnings }, 'markdown')
      .trimEnd()
      .split('\n')
    expect(lines[0]).toBe(`### Warnings (${count})`)
    expect(lines.at(-1)).toBe(lastLine)
    expect(lines).not.toContain('- src/file50.ts is unclaimed')
  })

  it.for([
    {
      name: 'an HTML comment that could close the PR report section',
      message: 'src/<!-- section:architecture:end -->&.ts is unclaimed',
      rendered:
        '- src/&lt;!-- section:architecture:end --&gt;&amp;.ts is unclaimed',
    },
    {
      name: 'underscores in a __mocks__ directory',
      message: 'src/composables/__mocks__/useAppMode.ts is unclaimed',
      rendered:
        '- src/composables/\\_\\_mocks\\_\\_/useAppMode.ts is unclaimed',
    },
    {
      name: 'a ** glob in a stale module path',
      message: 'minimap path matches no source files: src/minimap/**',
      rendered: '- minimap path matches no source files: src/minimap/\\*\\*',
    },
  ])('escapes $name', ({ message, rendered }) => {
    expect(
      formatReport(
        { errors: [], warnings: [{ message, file: 'src/x.ts' }] },
        'markdown',
      ),
    ).toContain(rendered)
  })

  it('renders nothing for a clean report', () => {
    expect(formatReport({ errors: [], warnings: [] }, 'markdown')).toBe('')
  })
})

function loadValidConfiguration(root: string) {
  const loaded = loadArchitectureConfiguration(root)
  assert(loaded.ok, loaded.ok ? '' : loaded.errors.join('\n'))
  return loaded.value
}

describe('buildCatalog', () => {
  it('reads module owners from CODEOWNERS', () => {
    const root = createRepository()
    const catalog = buildCatalog(
      loadValidConfiguration(root),
      parseCodeowners('/src/ @fallback\n/src/images/ @images-team\n'),
      [],
    )
    expect(catalog.domains[0].modules).toEqual([
      { path: 'src/images/**', owners: ['@images-team'] },
      { path: 'src/imageView.vue', owners: ['@fallback'] },
    ])
  })

  it('gives files under a nested path to that path instead of the enclosing directory', () => {
    const root = createRepository(
      {},
      {
        'src/images/viewer/Viewer.vue': '<template />',
        'docs/architecture/domains/records/viewer.domain.json': JSON.stringify({
          ...record,
          id: 'viewer',
          modules: [{ path: 'src/images/viewer/**' }],
          publicEntryPoints: [],
        }),
      },
    )
    const catalog = buildCatalog(
      loadValidConfiguration(root),
      parseCodeowners(
        '/src/images/ @images-team\n/src/images/viewer/ @viewer-team\n',
      ),
      [],
    )
    expect(
      catalog.domains.map(({ id, sourceFileCount, modules }) => ({
        id,
        sourceFileCount,
        owners: modules[0].owners,
      })),
    ).toEqual([
      { id: 'images', sourceFileCount: 3, owners: ['@images-team'] },
      { id: 'viewer', sourceFileCount: 1, owners: ['@viewer-team'] },
    ])
  })

  it('reports the imports each domain makes into other domains from the Fallow module graph', () => {
    const root = createRepository(
      {},
      {
        'src/images/viewer/Viewer.vue': '<template />',
        'src/zeta.ts': '',
        'docs/architecture/domains/records/viewer.domain.json': JSON.stringify({
          ...record,
          id: 'viewer',
          modules: [{ path: 'src/images/viewer/**' }],
          publicEntryPoints: [],
        }),
      },
    )
    const dot = [
      'digraph fallow {',
      '  n0 [label="src/images/viewer/Viewer.vue", fillcolor="#30a46c"];',
      '  n1 [label="src/images/index.ts", fillcolor="#30a46c"];',
      '  n2 [label="src/imageView.vue", fillcolor="#30a46c"];',
      '  n3 [label="src/zeta.ts", fillcolor="#30a46c"];',
      '  n4 [label="src/images/index.test.ts", fillcolor="#30a46c"];',
      '  n0 -> n1;',
      '  n0 -> n2;',
      '  n0 -> n3;',
      '  n4 -> n1;',
      '  n1 -> n0;',
      '}',
    ].join('\n')
    const catalog = buildCatalog(
      loadValidConfiguration(root),
      [],
      importEdges(dot),
    )
    expect(
      catalog.domains.map(({ id, dependencies }) => ({ id, dependencies })),
    ).toEqual([
      { id: 'images', dependencies: [{ domain: 'viewer', imports: 1 }] },
      { id: 'viewer', dependencies: [{ domain: 'images', imports: 2 }] },
    ])
  })

  it.for(['packages', 'tools'])(
    'reports coverage of src and %s source from directory and exact module paths',
    (workspace) => {
      const root = createRepository(
        {
          modules: [
            ...record.modules,
            { path: `${workspace}/widgets/src/index.ts` },
          ],
        },
        {
          'src/zeta.tsx': '',
          'src/imageViewer.test.ts': '',
          'src/images/nested/deep.vue': '<template />',
          'src/README.md': '',
          'apps/desktop/main.ts': '',
          [`${workspace}/widgets/src/index.ts`]: '',
          [`${workspace}/widgets/src/legacy.ts`]: '',
          [`${workspace}/widgets/vite.config.ts`]: '',
        },
      )
      const catalog = buildCatalog(loadValidConfiguration(root), [], [])
      expect(catalog.domains[0].sourceFileCount).toBe(5)
      expect(catalog.coverage).toEqual({
        total: 8,
        classified: 5,
        unclassified: 3,
        unclassifiedFiles: [
          `${workspace}/widgets/src/legacy.ts`,
          'src/imageViewer.test.ts',
          'src/zeta.tsx',
        ].sort(),
      })
    },
  )
})
