import { describe, expect, it } from 'vitest'

import { appFiles } from './liteAppFiles'

const ENTRY = '/repo/index.html'
const LITE = '/repo/lite.html'
const GRAPH_VIEW = '/repo/src/views/GraphView.vue'
const SIGNUP_VIEW = '/repo/src/platform/cloud/onboarding/CloudSignupView.vue'

interface ChunkFields {
  isEntry?: boolean
  facadeModuleId?: string | null
  moduleIds?: string[]
  imports?: string[]
  dynamicImports?: string[]
  css?: string[]
}

function chunk(
  fileName: string,
  {
    isEntry = false,
    facadeModuleId = null,
    moduleIds = [],
    imports = [],
    dynamicImports = [],
    css = []
  }: ChunkFields = {}
) {
  return {
    type: 'chunk' as const,
    fileName,
    isEntry,
    facadeModuleId,
    moduleIds,
    imports,
    dynamicImports,
    viteMetadata: { importedCss: new Set(css) }
  }
}

function asset(fileName: string) {
  return { type: 'asset' as const, fileName }
}

function bundleOf(
  ...outputs: (ReturnType<typeof chunk> | ReturnType<typeof asset>)[]
) {
  return Object.fromEntries(outputs.map((output) => [output.fileName, output]))
}

const BUNDLE = bundleOf(
  chunk('assets/index-a1.js', {
    isEntry: true,
    facadeModuleId: ENTRY,
    moduleIds: ['/repo/src/main.ts'],
    imports: ['assets/vendor-vue-core-b2.js', 'assets/router-c3.js'],
    css: ['assets/index-a1.css']
  }),
  chunk('assets/vendor-vue-core-b2.js'),
  chunk('assets/router-c3.js', { imports: ['assets/vendor-vue-core-b2.js'] }),
  chunk('assets/GraphView-d4.js', {
    facadeModuleId: GRAPH_VIEW,
    moduleIds: [GRAPH_VIEW, `${GRAPH_VIEW}?vue&type=style&index=0&lang.css`],
    imports: ['assets/litegraph-e5.js'],
    css: ['assets/GraphView-d4.css']
  }),
  chunk('assets/litegraph-e5.js'),
  chunk('assets/CloudSignupView-f6.js', {
    facadeModuleId: SIGNUP_VIEW,
    moduleIds: [SIGNUP_VIEW],
    imports: ['assets/vendor-vue-core-b2.js']
  }),
  chunk('assets/Preview3d-g7.js', {
    facadeModuleId: '/repo/src/renderer/extensions/linearMode/Preview3d.vue',
    moduleIds: ['/repo/src/renderer/extensions/linearMode/Preview3d.vue'],
    imports: ['assets/vendor-three-h8.js']
  }),
  chunk('assets/vendor-three-h8.js'),
  chunk('assets/lite-i9.js', {
    isEntry: true,
    facadeModuleId: LITE,
    moduleIds: ['/repo/src/platform/cloud/signedOutPreview/lite/main.ts'],
    imports: ['assets/lite-shared-j0.js']
  }),
  chunk('assets/lite-shared-j0.js'),
  asset('assets/index-a1.css'),
  asset('assets/GraphView-d4.css'),
  asset('assets/logo-k1.png'),
  asset('index.html'),
  asset('lite.html')
)

describe('appFiles', () => {
  it('lists the entry, the named lazy chunks, their static imports and their CSS once each', () => {
    expect(appFiles(BUNDLE, ENTRY, [], [SIGNUP_VIEW, GRAPH_VIEW])).toEqual([
      'assets/index-a1.js',
      'assets/index-a1.css',
      'assets/vendor-vue-core-b2.js',
      'assets/router-c3.js',
      'assets/CloudSignupView-f6.js',
      'assets/GraphView-d4.js',
      'assets/GraphView-d4.css',
      'assets/litegraph-e5.js'
    ])
  })

  it('leaves out lazy chunks it was not asked for, other entries, pictures and HTML', () => {
    const files = appFiles(BUNDLE, ENTRY, [], [GRAPH_VIEW])

    expect(files).not.toContain('assets/CloudSignupView-f6.js')
    expect(files).not.toContain('assets/Preview3d-g7.js')
    expect(files).not.toContain('assets/vendor-three-h8.js')
    expect(files).not.toContain('assets/lite-i9.js')
    expect(files).not.toContain('assets/lite-shared-j0.js')
    expect(files).not.toContain('assets/logo-k1.png')
    expect(files).not.toContain('index.html')
  })

  it('leaves out files outside /assets/', () => {
    const bundle = bundleOf(
      chunk('assets/index-a1.js', {
        isEntry: true,
        facadeModuleId: ENTRY,
        imports: ['extensions/core/custom-b2.js']
      }),
      chunk('extensions/core/custom-b2.js')
    )

    expect(appFiles(bundle, ENTRY, [], [])).toEqual(['assets/index-a1.js'])
  })

  it('follows the dynamic imports of startup chunks one level, with their static imports', () => {
    const bootstrap = '/repo/src/bootstrap.ts'
    const main = '/repo/src/main.ts'
    const bundle = bundleOf(
      chunk('assets/index-a1.js', {
        isEntry: true,
        facadeModuleId: ENTRY,
        moduleIds: [bootstrap],
        dynamicImports: ['assets/main-b2.js', 'assets/initRum-c3.js']
      }),
      chunk('assets/main-b2.js', {
        moduleIds: [main],
        imports: ['assets/vendor-vue-core-d4.js'],
        dynamicImports: ['assets/initTelemetry-e5.js'],
        css: ['assets/main-b2.css']
      }),
      chunk('assets/initRum-c3.js'),
      chunk('assets/vendor-vue-core-d4.js'),
      chunk('assets/initTelemetry-e5.js', {
        dynamicImports: ['assets/Preview3d-f6.js']
      }),
      chunk('assets/Preview3d-f6.js')
    )

    expect(appFiles(bundle, ENTRY, [bootstrap, main], [])).toEqual([
      'assets/index-a1.js',
      'assets/main-b2.js',
      'assets/main-b2.css',
      'assets/vendor-vue-core-d4.js',
      'assets/initRum-c3.js',
      'assets/initTelemetry-e5.js'
    ])
  })

  it.for([
    { name: 'the entry', entry: '/repo/missing.html', startup: [], lazy: [] },
    {
      name: 'a startup module',
      entry: ENTRY,
      startup: ['/repo/src/missing.ts'],
      lazy: []
    },
    {
      name: 'a lazy module',
      entry: ENTRY,
      startup: [],
      lazy: ['/repo/src/Missing.vue']
    }
  ])(
    'fails the build when no chunk holds $name',
    ({ entry, startup, lazy }) => {
      expect(() => appFiles(BUNDLE, entry, startup, lazy)).toThrow()
    }
  )
})
