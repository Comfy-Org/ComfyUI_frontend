import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import type { Page } from '@playwright/test'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { CuratedOutputHashes } from '@e2e/fixtures/customNode/outputHashes'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import {
  customNodeSuiteSettings,
  drainBackendToIdle,
  trackSubmittedPrompts,
} from '@e2e/fixtures/utils/customNodeSuite'
import { LocalDesktopTarget } from '@e2e/fixtures/customNode/ComfyTarget'
import {
  customNodeStartupErrors,
  isForeignExecutionNoise,
  staleRequiredStartupErrorRulesForPacks,
  unallowlistedGlobalExtensionErrorsForPacks,
  unallowlistedErrors,
} from '@e2e/fixtures/customNode/consoleErrorLedger'
import {
  AUTOGROW_CASES,
  customNodesManifest,
  expectedExtensionsFor,
  FRONTEND_ASSET_EXCLUSIONS,
  loadManifest,
  packIdentity,
  servesFrontendAssetsForPack,
  staleAutogrowApplicabilityIssues,
} from '@e2e/fixtures/customNode/manifest'
import { missingExpectedNodes } from '@e2e/fixtures/customNode/objectInfoValidator'
import {
  compareOutputHashes,
  hashSinkPayloads,
  recordObservedHashes,
} from '@e2e/fixtures/customNode/outputHashes'
import {
  collectConsoleErrors,
  startupConsoleErrors,
} from '@e2e/fixtures/utils/consoleErrorCollector'
import {
  errorSurfaces,
  expectNoVisibleErrors,
} from '@e2e/fixtures/utils/errorSurfaces'
import { assetPath } from '@e2e/fixtures/utils/paths'

const target = new LocalDesktopTarget()
const OBJECT_INFO_SANITY_FLOOR = 50
const CURATED_SINK_TYPES = ['PreviewAny', 'DisplayAny', 'ShowText|pysssss']

test.use({ initialSettings: customNodeSuiteSettings })

test.beforeEach(async ({ comfyPage }) => {
  trackSubmittedPrompts(comfyPage.page)
})

test.afterEach(async ({ comfyPage }) => {
  expect(
    await drainBackendToIdle(comfyPage.page, 10_000),
    'test-owned backend work did not reach idle during cleanup',
  ).toBe(0)
})

function readWorkflow(relativePath: string): ComfyWorkflowJSON {
  return JSON.parse(
    readFileSync(resolve(relativePath), 'utf-8'),
  ) as ComfyWorkflowJSON
}

async function nodeIdsByType(
  page: Page,
  classTypes: string[],
): Promise<string[]> {
  return await page.evaluate((types) => {
    const nodes = window.app!.graph.nodes
    return nodes
      .filter((node) => {
        const n = node as { comfyClass?: string; type?: string }
        return types.includes(n.comfyClass ?? n.type ?? '')
      })
      .map((node) => String(node.id))
  }, classTypes)
}

const manifestEntries = loadManifest()
const installedManifestPacks = manifestEntries.map((entry) => entry.pack)

test('Pack startup/load: custom extensions import without unallowlisted errors @custom-nodes', async ({
  comfyPage,
}) => {
  const startupErrors = customNodeStartupErrors(
    startupConsoleErrors(comfyPage.page),
  )
  expect(
    unallowlistedGlobalExtensionErrorsForPacks(
      installedManifestPacks,
      startupErrors,
    ),
    'custom extension failed while the application loaded it',
  ).toEqual([])
  expect(
    staleRequiredStartupErrorRulesForPacks(
      installedManifestPacks,
      startupErrors,
    ),
    'stale required startup extension errors',
  ).toEqual([])
})

for (const entry of manifestEntries) {
  const workflowRelative = `browser_tests/${entry.workflow}`

  test.describe(`custom node: ${entry.pack} @custom-nodes`, () => {
    for (const vueNodesEnabled of [false, true]) {
      test(
        `Pack startup/load: expected nodes register, render with VueNodes=${vueNodesEnabled}, and frontend integration is present`,
        { tag: vueNodesEnabled ? ['@vue-nodes'] : [] },
        async ({ comfyPage }) => {
          test.setTimeout(entry.timeoutMs)
          const objectInfo = await target.getObjectInfo(comfyPage.page)
          expect(
            Object.keys(objectInfo).length,
            'object_info sanity floor',
          ).toBeGreaterThan(OBJECT_INFO_SANITY_FLOOR)
          const missing = missingExpectedNodes(objectInfo, entry.expectedNodes)
          expect(
            missing,
            `${entry.pack} not installed on this backend (missing: ${missing.join(', ')})`,
          ).toEqual([])
          await expectNoVisibleErrors(comfyPage.page, 'at startup')

          const ownedAutogrowCases = AUTOGROW_CASES.filter(
            ({ pack }) => pack.toLowerCase() === entry.pack.toLowerCase(),
          )
          const webDirectory =
            'webDirectory' in entry ? entry.webDirectory : undefined
          if (
            expectedExtensionsFor(entry).length > 0 ||
            ownedAutogrowCases.length > 0 ||
            webDirectory !== undefined
          ) {
            const registered = await comfyPage.page.evaluate(() =>
              window.app!.extensions.map((extension) => extension.name),
            )
            const servedCustomNodePaths =
              webDirectory !== undefined ||
              ownedAutogrowCases.some(
                ({ extensionName }) =>
                  !expectedExtensionsFor(entry).includes(extensionName),
              )
                ? await comfyPage.page.evaluate(() =>
                    window.app!.api.getExtensions(),
                  )
                : []
            for (const name of expectedExtensionsFor(entry))
              expect(
                registered,
                `${entry.pack}: frontend extension "${name}" not registered - pack JS did not load`,
              ).toContain(name)
            if (webDirectory !== undefined) {
              const servesAssets = servesFrontendAssetsForPack(
                servedCustomNodePaths,
                entry.pack,
              )
              if (entry.pack in FRONTEND_ASSET_EXCLUSIONS) {
                const exclusion = FRONTEND_ASSET_EXCLUSIONS[entry.pack]
                expect(packIdentity(entry)).toBe(exclusion.deployRef)
                expect(webDirectory).toBe(exclusion.webDirectory)
                expect(
                  servesAssets,
                  `${entry.pack}: frontend assets are now served - remove the stale exclusion`,
                ).toBe(false)
              } else
                expect(
                  servesAssets,
                  `${entry.pack}: supported_nodes.yaml declares web_directory=${webDirectory}, but the backend serves no extension path for this pack`,
                ).toBe(true)
            }
            const staleAutogrowApplicability = staleAutogrowApplicabilityIssues(
              {
                pack: entry.pack,
                expectedExtensions: expectedExtensionsFor(entry),
              },
              registered,
              servedCustomNodePaths,
            )
            expect(
              staleAutogrowApplicability,
              `${entry.pack}: ${staleAutogrowApplicability.join('; ')}`,
            ).toEqual([])
          }

          const consoleErrors = collectConsoleErrors(comfyPage.page)
          await comfyPage.nodeOps.clearGraph()

          const addedIds: string[] = []
          for (const classType of entry.expectedNodes) {
            const node = await comfyPage.nodeOps.addNode(classType)
            addedIds.push(String(node.id))
          }
          await comfyPage.nextFrame()

          await comfyPage.expectNodeCount(entry.expectedNodes.length)
          if (vueNodesEnabled)
            for (const id of addedIds)
              await expect(
                comfyPage.vueNodes.getNodeLocator(id),
                `pack node ${id} mounted as its own Vue node, not just counted`,
              ).toBeVisible()

          consoleErrors.stop()
          expect(
            unallowlistedErrors(
              entry.pack,
              consoleErrors.errors.filter(
                (error) => !isForeignExecutionNoise(error),
              ),
            ),
            `console errors with VueNodes=${vueNodesEnabled}`,
          ).toEqual([])
          await expectNoVisibleErrors(
            comfyPage.page,
            `after VueNodes=${vueNodesEnabled} pass`,
          )
        },
      )
    }

    if (entry.tiers.includes('run'))
      test('Curated workflow execution: completes without error', async ({
        comfyPage,
      }) => {
        test.setTimeout(entry.timeoutMs + 15_000)
        const objectInfo = await target.getObjectInfo(comfyPage.page)
        const missing = missingExpectedNodes(objectInfo, entry.expectedNodes)
        expect(
          missing,
          `run-tier nodes unavailable for ${entry.pack}: ${missing.join(', ')}`,
        ).toEqual([])
        await expectNoVisibleErrors(comfyPage.page, 'at startup')

        const consoleErrors = collectConsoleErrors(comfyPage.page)
        const workflow = readWorkflow(workflowRelative)
        await comfyPage.workflow.loadGraphData(workflow)
        const expectedNodeIds: string[] = []
        for (const type of entry.expectedNodes) {
          const ids = await nodeIdsByType(comfyPage.page, [type])
          expect(
            ids.length,
            `expectedNodes drift: ${type} is not in the curated workflow ${entry.workflow}`,
          ).toBeGreaterThan(0)
          expectedNodeIds.push(...ids)
        }
        const result = await target.runWorkflow(comfyPage.page, {
          expectedNodeIds,
          timeoutMs: entry.timeoutMs,
        })

        expect(
          result.outcome,
          result.clientError ?? JSON.stringify(result.error ?? {}),
        ).toBe('PASS')
        const sinkIds = await nodeIdsByType(comfyPage.page, CURATED_SINK_TYPES)
        expect(
          sinkIds.length,
          `curated workflow ${entry.workflow} has no observable display sink`,
        ).toBeGreaterThan(0)
        for (const sinkId of sinkIds)
          expect(
            result.outputsByNode[sinkId],
            `sink node ${sinkId} produced no ui payload`,
          ).toBeTruthy()

        const recordMode = process.env.RECORD_OUTPUT_HASHES
        assert(
          recordMode === undefined || recordMode === '1',
          `unrecognized RECORD_OUTPUT_HASHES value '${recordMode}' - the only mode is '1'`,
        )
        const compareMode = process.env.CN_ENABLE_S15
        assert(
          compareMode === undefined ||
            compareMode === '0' ||
            compareMode === '1',
          `unrecognized CN_ENABLE_S15 value '${compareMode}' - expected '0' or '1'`,
        )
        if (recordMode === '1' || compareMode === '1') {
          expect(
            customNodesManifest(),
            'S15 is calibrated only for the six-pack Core manifest',
          ).toBe('core')
          const outputHashesPath = resolve(
            'browser_tests/fixtures/data/curatedOutputHashes.core.json',
          )
          const curatedOutputHashes: CuratedOutputHashes | null = existsSync(
            outputHashesPath,
          )
            ? (JSON.parse(
                readFileSync(outputHashesPath, 'utf-8'),
              ) as CuratedOutputHashes)
            : null
          const observed = await hashSinkPayloads(
            result.outputsByNode,
            async (ref) => {
              const encoded = await comfyPage.page.evaluate(async (file) => {
                const query = new URLSearchParams({
                  filename: file.filename,
                  subfolder: file.subfolder,
                  type: file.type,
                })
                const response = await window.app!.api.fetchApi(
                  `/view?${query}`,
                )
                if (!response.ok) return { status: response.status, body: '' }
                const bytes = new Uint8Array(await response.arrayBuffer())
                let binary = ''
                for (const byte of bytes) binary += String.fromCharCode(byte)
                return { status: response.status, body: btoa(binary) }
              }, ref)
              expect(encoded.status, `S15: /api/view ${ref.filename}`).toBe(200)
              return Buffer.from(encoded.body, 'base64')
            },
          )
          const workflowKey = `${entry.pack}/${basename(entry.workflow)}`
          if (recordMode === '1') {
            recordObservedHashes(
              'test-results/curatedOutputHashes.recorded.json',
              workflowKey,
              observed,
            )
            expect(
              null,
              `RECORD_OUTPUT_HASHES: wrote ${Object.keys(observed).length} hash(es) for ${workflowKey} - the artifact is the product, this is not a pass`,
            ).not.toBeNull()
          } else if (!process.env.CI) {
            console.log(
              `S15 compare skipped off-CI for ${workflowKey} - baselines encode the CI recording environment; CI enforces`,
            )
          } else {
            expect(
              curatedOutputHashes,
              `S15: no committed hashes for Core (${outputHashesPath}) - record them with RECORD_OUTPUT_HASHES=1`,
            ).not.toBeNull()
            expect(
              curatedOutputHashes!.recordedAt.core,
              'S15 baseline must match the pinned ComfyUI core under test',
            ).toBe(process.env.CN_OUTPUT_HASHES_CORE)
            expect(
              compareOutputHashes({
                workflowKey,
                observed,
                committed: curatedOutputHashes!,
              }),
              'S15 output regression',
            ).toEqual([])
          }
        }

        await expectNoVisibleErrors(comfyPage.page, 'after run')
        consoleErrors.stop()
        expect(
          unallowlistedErrors(entry.pack, consoleErrors.errors),
          'console errors during curated run',
        ).toEqual([])
      })
  })
}

test('harness self-check: captures a real execution error @custom-nodes', async ({
  comfyPage,
}) => {
  test.setTimeout(30_000)
  const objectInfo = await target.getObjectInfo(comfyPage.page)
  expect(
    Object.keys(objectInfo).length,
    'object_info sanity floor',
  ).toBeGreaterThan(OBJECT_INFO_SANITY_FLOOR)
  expect(
    'DevToolsErrorRaiseNode' in objectInfo,
    'harness self-check requires ComfyUI_devtools',
  ).toBe(true)

  await comfyPage.workflow.loadGraphData(
    readWorkflow(assetPath('nodes/execution_error.json')),
  )
  const result = await target.runWorkflow(comfyPage.page, {
    expectedNodeIds: [],
    timeoutMs: 15000,
  })

  expect(result.outcome).toBe('EXECUTION_ERROR')
  expect(result.error?.exceptionType).toBeTruthy()
  expect(result.error?.exceptionMessage).toBe('Error node was called!')
  expect(result.executedNodes.length).toBeGreaterThan(0)
  await expect(errorSurfaces(comfyPage.page).errorOverlay).toBeVisible()
})

test('collector self-check: captures uncaught page exceptions @custom-nodes', async ({
  comfyPage,
}) => {
  const collected = collectConsoleErrors(comfyPage.page)
  await comfyPage.page.evaluate(() => {
    setTimeout(() => {
      throw new Error('cn-collector-self-check')
    }, 0)
  })
  await expect
    .poll(
      () =>
        collected.errors.find((error) =>
          error.includes('cn-collector-self-check'),
        ) ?? '',
    )
    .toMatch(/Error: cn-collector-self-check\n\s+at /)
  collected.stop()
})

test('attribution self-check: a foreign-prompt terminal event cannot fail this run @custom-nodes', async ({
  comfyPage,
}) => {
  test.setTimeout(30_000)
  const objectInfo = await target.getObjectInfo(comfyPage.page)
  expect(
    ['PrimitiveInt', 'PreviewAny'].filter((node) => !(node in objectInfo)),
    'attribution self-check requires core PrimitiveInt and PreviewAny',
  ).toEqual([])
  await comfyPage.workflow.loadGraphData(
    readWorkflow(assetPath('customNodes/core_smoke.json')),
  )
  await comfyPage.page.evaluate(() => {
    const w = window as unknown as {
      __cnEvents?: object[]
      __cnSelfCheckTimer?: ReturnType<typeof setInterval>
    }
    w.__cnSelfCheckTimer = setInterval(() => {
      const sink = w.__cnEvents
      if (!sink || sink.length === 0) return
      sink.push({
        type: 'execution_error',
        prompt_id: 'cn-foreign-self-check',
        exception_type: 'ForeignError',
        node_id: '424242',
      })
      clearInterval(w.__cnSelfCheckTimer)
    }, 25)
  })
  const result = await target.runWorkflow(comfyPage.page, {
    expectedNodeIds: await nodeIdsByType(comfyPage.page, [
      'PrimitiveInt',
      'PreviewAny',
    ]),
    timeoutMs: 15000,
  })
  const injectionLanded = await comfyPage.page.evaluate(() => {
    const w = window as unknown as {
      __cnEvents?: { prompt_id?: string }[]
      __cnSelfCheckTimer?: ReturnType<typeof setInterval>
    }
    clearInterval(w.__cnSelfCheckTimer)
    return (w.__cnEvents ?? []).some(
      (event) => event.prompt_id === 'cn-foreign-self-check',
    )
  })
  expect(
    injectionLanded,
    'positive control: the foreign terminal event was injected during the run',
  ).toBe(true)
  expect(result.outcome, JSON.stringify(result.error ?? {})).toBe('PASS')
  expect(result.error).toBeUndefined()
})
