import type { IConfiguration } from 'dependency-cruiser'
import { escapeRegExp } from 'es-toolkit'

import jobQueue from './docs/architecture/domains/records/job-queue.domain.json' with { type: 'json' }

const testFile = '\\.(test|spec|stories)\\.ts$|/__tests?__/|/test/'
const sourceRoots =
  'src|__mocks__|packages|scripts|tools|browser_tests|build|\\.storybook|node_modules'
const rootSourceFile = '[^/]+\\.[cm]?[jt]s$'

export default {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'assets-core-is-independent-of-application-runtime',
      severity: 'error',
      from: { path: '^packages/assets-core/src/', pathNot: testFile },
      to: {
        path: '^(src/|packages/(api-client|account-core|account-ui|graph-model)/|node_modules/(vue|pinia|@vueuse)/|node_modules/\\.pnpm/[^/]+/node_modules/(vue|pinia|@vueuse)/)',
      },
    },
    {
      name: 'api-client-does-not-import-application',
      severity: 'error',
      from: { path: '^packages/api-client/src/', pathNot: testFile },
      to: { path: '^src/' },
    },
    {
      name: 'queue-consumers-use-public-entry-points',
      severity: 'error',
      from: { path: '^src/', pathNot: `^src/platform/queue/|${testFile}` },
      to: {
        path: '^src/platform/queue/',
        pathNot: jobQueue.publicEntryPoints.map(
          (path) => `^${escapeRegExp(path)}$`,
        ),
      },
    },
    {
      name: 'agent-feedback-through-platform-support',
      severity: 'error',
      from: { path: '^src/workbench/extensions/agent/', pathNot: testFile },
      to: { path: '^src/platform/surveys/openTypeformDialog\\.ts$' },
    },
    {
      name: 'workspace-does-not-own-billing-or-account-ui',
      severity: 'error',
      from: { path: '^src/platform/workspace/', pathNot: testFile },
      to: { path: '^src/platform/(billing|account)/' },
    },
    {
      name: 'billing-uses-workspace-ports',
      severity: 'error',
      from: { path: '^src/platform/billing/', pathNot: testFile },
      to: { path: '^src/platform/workspace/(api|stores|composables)/' },
    },
    {
      name: 'billing-does-not-own-account-ui',
      severity: 'error',
      from: { path: '^src/platform/billing/', pathNot: testFile },
      to: { path: '^src/platform/account/' },
    },
    {
      name: 'shared-ingest-is-domain-independent',
      severity: 'error',
      from: { path: '^src/platform/remote/ingest/', pathNot: testFile },
      to: { path: '^src/platform/(workspace|billing|account)/' },
    },
    {
      name: 'litegraph-does-not-import-the-app',
      severity: 'error',
      from: {
        path: '^packages/litegraph/',
        pathNot: '/__(fixtures|mocks)__/',
      },
      to: { path: '^src/' },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    includeOnly: {
      path: `^(${sourceRoots}|\\.github/scripts)/|^${rootSourceFile}`,
    },
    exclude: {
      path: [
        `^(?!(${sourceRoots}|\\.github)(/|$)|${rootSourceFile})`,
        '^src/__ecs_matrix__/',
        '^packages/[^/]+/(dist|dist-types)/',
        '^(apps|packages|tools)/[^/]+/node_modules/',
      ],
    },
    enhancedResolveOptions: {
      extensions: ['.ts', '.mts', '.js', '.mjs', '.vue', '.json'],
      mainFields: ['module', 'main', 'types'],
      exportsFields: ['exports'],
      conditionNames: ['import', 'default'],
    },
  },
} satisfies IConfiguration
