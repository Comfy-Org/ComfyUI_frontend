import { preferArrayContaining } from './arrayContaining.ts'
import { noBritishSpelling } from './britishSpelling.ts'
import {
  noAgentIngestPassthrough,
  noDuplicateIngestType
} from './comfyIngestTypes.ts'
import {
  noComfyPageSetupCall,
  preferInitialSettings,
} from './comfyPageSetup.ts'
import { useGlobalPinia } from './globalPinia.ts'
import {
  noJsExtensionImports,
  noRelativePackages,
  noRelativeParentPaths,
  noRestrictedPaths,
  noUselessPathSegments,
} from './importPaths.ts'
import { noAppSingletonImport } from './noAppSingletonImport.ts'
import { noFloatingSettingWrite } from './noFloatingSettingWrite.ts'
import { noDirectWebStorage } from './noDirectWebStorage.ts'
import { noDirectErrorSinkCall } from './errorSinkCalls.ts'
import { noNewErrorThrow } from './noNewErrorThrow.ts'
import { noReexports } from './noReexports.ts'
import { noConditionalTestLogic } from './conditionalTestLogic.ts'
import { noThrowInExpectPoll } from './playwrightPoll.ts'
import { noPositionalBooleanParams } from './positionalBoolean.ts'
import {
  noDeprecatedApiSchema,
  noDirectSelectionWrite,
  noDirectTransformWrite,
  noDomInComputed,
  noEs2023ArrayMethod,
  noJsPrivateClassMembers,
  noMisplacedSpecFiles,
  noNewZodForRemoteApiTypes,
  noNewZodServerResponseSchema,
  noPlaywrightImportsInFixtureData,
  noPrimeVueImports,
  noStaticallyDisabledTest,
  noUnitTestFilesInBrowserTests,
  noUnsafeErrorAssertion,
  noVitestMockMethodNames,
} from './restrictedSyntax.ts'
import {
  noImportActual,
  noMockedInExpect,
  noModuleScopeVitestMocks,
  noPersistentLiteGraphRegistration,
  noRedundantConsoleSpy,
  noRedundantFetchStub,
  noRedundantLiteGraphCleanup,
  noRedundantVitestCleanup,
} from './vitestCleanup.ts'
import { tsExpectErrorAssertsCompilerError } from './tsExpectError.ts'
import { noUnreadHoistedMockState } from './vitestHoisted.ts'
import { noRenderInWatchEffect } from './watchEffectRendering.ts'

export default {
  meta: { name: 'comfy' },
  rules: {
    'no-agent-ingest-passthrough': noAgentIngestPassthrough,
    'no-app-singleton-import': noAppSingletonImport,
    'no-british-spelling': noBritishSpelling,
    'no-comfy-page-setup-call': noComfyPageSetupCall,
    'no-conditional-test-logic': noConditionalTestLogic,
    'no-deprecated-api-schema': noDeprecatedApiSchema,
    'no-direct-error-sink-call': noDirectErrorSinkCall,
    'no-direct-selection-write': noDirectSelectionWrite,
    'no-direct-web-storage': noDirectWebStorage,
    'no-direct-transform-write': noDirectTransformWrite,
    'no-dom-in-computed': noDomInComputed,
    'no-js-extension-imports': noJsExtensionImports,
    'no-js-private-class-members': noJsPrivateClassMembers,
    'no-duplicate-ingest-type': noDuplicateIngestType,
    'no-es2023-array-method': noEs2023ArrayMethod,
    'no-floating-setting-write': noFloatingSettingWrite,
    'no-import-actual': noImportActual,
    'no-misplaced-spec-files': noMisplacedSpecFiles,
    'no-mocked-in-expect': noMockedInExpect,
    'no-module-scope-vitest-mocks': noModuleScopeVitestMocks,
    'no-new-error-throw': noNewErrorThrow,
    'no-new-zod-for-remote-api-types': noNewZodForRemoteApiTypes,
    'no-new-zod-server-response-schema': noNewZodServerResponseSchema,
    'no-persistent-litegraph-registration': noPersistentLiteGraphRegistration,
    'no-playwright-imports-in-fixture-data': noPlaywrightImportsInFixtureData,
    'no-positional-boolean-params': noPositionalBooleanParams,
    'no-primevue-imports': noPrimeVueImports,
    'no-render-in-watch-effect': noRenderInWatchEffect,
    'no-statically-disabled-test': noStaticallyDisabledTest,
    'no-redundant-console-spy': noRedundantConsoleSpy,
    'no-redundant-fetch-stub': noRedundantFetchStub,
    'no-redundant-litegraph-cleanup': noRedundantLiteGraphCleanup,
    'no-redundant-vitest-cleanup': noRedundantVitestCleanup,
    'no-reexports': noReexports,
    'no-relative-packages': noRelativePackages,
    'no-relative-parent-paths': noRelativeParentPaths,
    'no-restricted-paths': noRestrictedPaths,
    'no-throw-in-expect-poll': noThrowInExpectPoll,
    'no-unit-test-files-in-browser-tests': noUnitTestFilesInBrowserTests,
    'no-unread-hoisted-mock-state': noUnreadHoistedMockState,
    'no-unsafe-error-assertion': noUnsafeErrorAssertion,
    'no-useless-path-segments': noUselessPathSegments,
    'no-vitest-mock-method-names': noVitestMockMethodNames,
    'prefer-array-containing': preferArrayContaining,
    'prefer-initial-settings': preferInitialSettings,
    'ts-expect-error-asserts-compiler-error': tsExpectErrorAssertsCompilerError,
    'use-global-pinia': useGlobalPinia,
  },
}
