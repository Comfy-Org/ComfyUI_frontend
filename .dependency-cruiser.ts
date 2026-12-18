import type { IConfiguration } from 'dependency-cruiser'
import { escapeRegExp } from 'es-toolkit'

import jobQueue from './docs/architecture/domains/records/job-queue.domain.json' with { type: 'json' }

const testFile = '\\.(test|spec|stories)\\.ts$|/__tests?__/|/test/'
const nodeApiFixture = '^browser_tests/fixtures/data/nodeApiFixturePack\\.ts$'
const nodeApiBuilders =
  '^(scripts/prepare-types|build/plugins/publishedNodeApiPlugin)\\.ts$'
const sourceRoots =
  'src|__mocks__|packages|scripts|tools|browser_tests|build|\\.storybook|node_modules'
const rootSourceFile = '[^/]+\\.[cm]?[jt]s$'

export default {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true }
    },
    {
      name: 'assets-core-is-independent-of-application-runtime',
      severity: 'error',
      from: { path: '^packages/assets-core/src/', pathNot: testFile },
      to: {
        path: '^(src/|packages/(api-client|account-core|account-ui|graph-model)/|node_modules/(vue|pinia|@vueuse)/|node_modules/\\.pnpm/[^/]+/node_modules/(vue|pinia|@vueuse)/)'
      }
    },
    {
      name: 'api-client-does-not-import-application',
      severity: 'error',
      from: { path: '^packages/api-client/src/', pathNot: testFile },
      to: { path: '^src/' }
    },
    {
      name: 'queue-consumers-use-public-entry-points',
      severity: 'error',
      from: { path: '^src/', pathNot: `^src/platform/queue/|${testFile}` },
      to: {
        path: '^src/platform/queue/',
        pathNot: jobQueue.publicEntryPoints.map(
          (path) => `^${escapeRegExp(path)}$`
        )
      }
    },
    {
      name: 'agent-feedback-through-platform-support',
      severity: 'error',
      from: { path: '^src/workbench/extensions/agent/', pathNot: testFile },
      to: { path: '^src/platform/surveys/openTypeformDialog\\.ts$' }
    },
    {
      name: 'workspace-does-not-own-billing-or-account-ui',
      severity: 'error',
      from: { path: '^src/platform/workspace/', pathNot: testFile },
      to: { path: '^src/platform/(billing|account)/' }
    },
    {
      name: 'billing-uses-workspace-ports',
      severity: 'error',
      from: { path: '^src/platform/billing/', pathNot: testFile },
      to: { path: '^src/platform/workspace/(api|stores|composables)/' }
    },
    {
      name: 'billing-does-not-own-account-ui',
      severity: 'error',
      from: { path: '^src/platform/billing/', pathNot: testFile },
      to: { path: '^src/platform/account/' }
    },
    {
      name: 'shared-ingest-is-domain-independent',
      severity: 'error',
      from: { path: '^src/platform/remote/ingest/', pathNot: testFile },
      to: { path: '^src/platform/(workspace|billing|account)/' }
    },
    {
      name: 'node-api-host-entry',
      comment:
        'The host reaches the node API at run time only through its dispatcher over every version, the always-enabled extension name, the identity table every surface shares, and the shared commit emitter, reads, records, node state, pack property names, callback mark and serialize choice that the lazily loaded extension runtime builds on (ADR-EXTENSIONS-NODE-API-0070 decision 7, ADR-EXTENSIONS-NODE-API-0071 Consequences).',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/nodeApi/',
          testFile,
          nodeApiFixture,
          nodeApiBuilders
        ]
      },
      to: {
        path: '^src/platform/nodeApi/',
        pathNot:
          '^src/platform/nodeApi/(nodeApiHost|shared/canvasSource|shared/commits|shared/identities|shared/nodeState|shared/packProperties|shared/reads|shared/records|shared/runningAs|shared/serializeWidgets|v4/defs/nodeTypeHooksName|v4/types)\\.ts$'
      }
    },
    {
      name: 'node-api-build-entry',
      comment:
        'The declaration and module builders need only the version list. Keep the application runtime out of both.',
      severity: 'error',
      from: { path: nodeApiBuilders },
      to: {
        path: '^src/platform/nodeApi/',
        pathNot: '^src/platform/nodeApi/versionNames\\.ts$'
      }
    },
    {
      name: 'node-api-host-types-only',
      comment:
        'The host reads the published types and the canvas seam, and does not import them at run time.',
      severity: 'error',
      from: {
        pathNot: '^src/platform/nodeApi/'
      },
      to: {
        path: '^src/platform/nodeApi/(v4/types|shared/canvasSource)\\.ts$',
        dependencyTypesNot: ['type-only']
      }
    },
    {
      name: 'node-api-store-is-host-only',
      comment:
        "Only the host dispatcher reaches a version's store (ADR-EXTENSIONS-NODE-API-0070 decision 7).",
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/',
        pathNot: ['^src/platform/nodeApi/nodeApiHost\\.ts$', testFile]
      },
      to: {
        path: '^src/platform/nodeApi/v[0-9]+/comfyApiStore\\.ts$'
      }
    },
    {
      name: 'node-api-shared-is-version-free',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/shared/'
      },
      to: {
        path: '^src/platform/nodeApi/v[0-9]+/'
      }
    },
    {
      name: 'node-api-only-the-root-composes',
      comment:
        'Only comfyApi.ts imports the feature folders; the other root files are the read layer every feature uses.',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/[^/]+\\.ts$',
        pathNot: [
          '^src/platform/nodeApi/v4/(comfyApi|comfyApiStore)\\.ts$',
          testFile
        ]
      },
      to: {
        path: '^src/platform/nodeApi/v4/[^/]+/'
      }
    },
    {
      name: 'node-api-edit-layer',
      comment:
        'Features import downward only: edit, widgets, defs, execution; events sit over edit.',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/edit/',
        pathNot: testFile
      },
      to: {
        path: '^src/platform/nodeApi/v4/(widgets|defs|events|execution|utilities)/'
      }
    },
    {
      name: 'node-api-widgets-layer',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/widgets/'
      },
      to: {
        path: '^src/platform/nodeApi/v4/(defs|events|execution|utilities)/'
      }
    },
    {
      name: 'node-api-defs-layer',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/defs/'
      },
      to: {
        path: '^src/platform/nodeApi/v4/(events|execution|utilities)/'
      }
    },
    {
      name: 'node-api-execution-layer',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/execution/'
      },
      to: {
        path: '^src/platform/nodeApi/v4/(events|utilities)/'
      }
    },
    {
      name: 'node-api-events-layer',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/events/'
      },
      to: {
        path: '^src/platform/nodeApi/v4/(widgets|defs|execution|utilities)/'
      }
    },
    {
      name: 'node-api-utilities-layer',
      comment:
        'The platform services stand beside the graph features and import none of them.',
      severity: 'error',
      from: {
        path: '^src/platform/nodeApi/v4/utilities/',
        pathNot: testFile
      },
      to: {
        path: '^src/platform/nodeApi/v4/(edit|widgets|defs|events|execution)/'
      }
    }
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    includeOnly: {
      path: `^(${sourceRoots}|\\.github/scripts)/|^${rootSourceFile}`
    },
    exclude: {
      path: [
        `^(?!(${sourceRoots}|\\.github)(/|$)|${rootSourceFile})`,
        '^src/__ecs_matrix__/',
        '^packages/[^/]+/(dist|dist-types)/',
        '^(apps|packages|tools)/[^/]+/node_modules/'
      ]
    },
    enhancedResolveOptions: {
      extensions: ['.ts', '.mts', '.js', '.mjs', '.vue', '.json'],
      mainFields: ['module', 'main', 'types'],
      exportsFields: ['exports'],
      conditionNames: ['import', 'default']
    }
  }
} satisfies IConfiguration
