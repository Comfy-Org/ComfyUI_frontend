import { expect } from '@playwright/test'

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect, comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { SubgraphHelper } from '@e2e/fixtures/helpers/SubgraphHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { UserDataHelper } from '@e2e/fixtures/helpers/UserDataHelper'
import type { PromotedWidgetEntry } from '@e2e/fixtures/utils/promotedWidgets'
import {
  getPromotedWidgetCount,
  getPromotedWidgetNames,
  getPromotedWidgets
} from '@e2e/fixtures/utils/promotedWidgets'

const DUPLICATE_IDS_WORKFLOW = 'subgraphs/subgraph-nested-duplicate-ids'
const PRIMITIVE_FANOUT_MULTI_HOST_WORKFLOW =
  'subgraphs/subgraph-primitive-fanout-multi-host'
const UNRESOLVABLE_PROXY_WORKFLOW =
  'subgraphs/subgraph-unresolvable-proxy-widget'

const renderModes = [
  { name: 'litegraph', vueNodesEnabled: false },
  { name: 'vue nodes', vueNodesEnabled: true }
] as const

interface HostWidgetSnapshot {
  name: string
  sourceNodeId: string | null
  sourceWidgetName: string | null
  value: unknown
}

interface PrimitiveFanoutSnapshot {
  hostWidgetNames: string[]
  hostWidgetValues: HostWidgetSnapshot[]
  interiorWidgetValues: unknown[]
  primitiveOutputLinks: unknown
  primitiveOriginLinkCount: number
  serializedProperties: Record<string, unknown>
}

async function getPrimitiveFanoutSnapshot(
  comfyPage: ComfyPage,
  hostNodeId: string
): Promise<PrimitiveFanoutSnapshot> {
  const localHostNodeId = toNodeId(hostNodeId)
  return comfyPage.page.evaluate((id) => {
    const graph = window.app!.canvas.graph!
    const hostNode = graph.getNodeById(id)
    if (!hostNode?.isSubgraphNode()) {
      throw new Error(`Host node ${id} is not a SubgraphNode`)
    }

    const primitiveNode = hostNode.subgraph
      .findNodesByType('PrimitiveNode', [])
      .at(0)
    const primitiveOriginLinkCount = [
      ...hostNode.subgraph.links.values()
    ].filter((link) => link.origin_id === primitiveNode?.id).length
    const serialized = window.app!.graph.serialize()
    const serializedNode = serialized.nodes.find(
      (candidate) => String(candidate.id) === String(id)
    )

    return {
      hostWidgetNames: hostNode.widgets.map((widget) => widget.name),
      hostWidgetValues: hostNode.widgets.map((widget) => ({
        name: widget.name,
        sourceNodeId:
          'sourceNodeId' in widget && typeof widget.sourceNodeId === 'string'
            ? widget.sourceNodeId
            : null,
        sourceWidgetName:
          'sourceWidgetName' in widget &&
          typeof widget.sourceWidgetName === 'string'
            ? widget.sourceWidgetName
            : null,
        value: widget.value
      })),
      interiorWidgetValues: hostNode.subgraph._nodes.flatMap((node) =>
        (node.widgets ?? []).map((widget) => widget.value)
      ),
      primitiveOutputLinks: primitiveNode?.outputs.at(0)?.links ?? null,
      primitiveOriginLinkCount,
      serializedProperties: serializedNode?.properties ?? {}
    }
  }, localHostNodeId)
}

async function getSerializedSubgraphNodeProperties(
  comfyPage: ComfyPage,
  hostNodeId: string
): Promise<Record<string, unknown>> {
  return comfyPage.page.evaluate((id) => {
    const serialized = window.app!.graph.serialize()
    const node = serialized.nodes.find(
      (candidate) => String(candidate.id) === id
    )
    return node?.properties ?? {}
  }, hostNodeId)
}

async function expectPromotedWidgetsToResolveToInteriorNodes(
  comfyPage: ComfyPage,
  hostSubgraphNodeId: string,
  widgets: PromotedWidgetEntry[]
) {
  expect(widgets.length).toBeGreaterThan(0)

  const hostNodeId = toNodeId(hostSubgraphNodeId)
  const interiorNodeIds = widgets.map(([id]) => toNodeId(id))
  const results = await comfyPage.page.evaluate(
    ([hostId, ids]) => {
      const graph = window.app!.graph
      const hostNode = graph.getNodeById(hostId)
      if (!hostNode?.isSubgraphNode()) return ids.map(() => false)

      return ids.map((id) => {
        const interiorNode = hostNode.subgraph.getNodeById(id)
        return interiorNode != null
      })
    },
    [hostNodeId, interiorNodeIds] as const
  )

  expect(results).toEqual(widgets.map(() => true))
}

test.describe('Subgraph Serialization', { tag: ['@subgraph'] }, () => {
  for (const mode of renderModes) {
    // Renderer selection rides on the `@vue-nodes` tag so the base fixture owns
    // it: `setupSettings` writes `Comfy.VueNodes.Enabled` true for tagged tests
    // and false for every other one. Setting it at runtime instead left the
    // server-persisted value enabled for whatever ran next on the same worker
    // user, and skipped the tag-gated Vue node waits in the workflow helpers.
    test.describe(
      `(${mode.name})`,
      { tag: mode.vueNodesEnabled ? ['@vue-nodes'] : [] },
      () => {
        test('Empty promoted text survives save and reload', async ({
          comfyPage
        }) => {
          const userData = new UserDataHelper(
            comfyPage.request,
            comfyPage.id,
            comfyPage.url
          )
          const savedWorkflow = `empty-promoted-text-${mode.vueNodesEnabled ? 'vue' : 'legacy'}`
          const savedArtifact = () =>
            userData.readText(`workflows/${savedWorkflow}.json`)
          const promotedText = () =>
            comfyPage.page.getByRole('textbox', { name: 'text', exact: true })
          // This fixture ships the widget empty on the host AND on the interior
          // CLIPTextEncode, so "empty after reload" is also satisfied by a reset
          // to that default. Persisting a non-empty sentinel first is what tells
          // the two apart: if the clear is dropped as falsy, this string comes
          // back instead of an empty one.
          const baseline = 'value that must be cleared'

          await test.step('load the promoted-text subgraph', async () => {
            await comfyPage.workflow.setupWorkflowsDirectory({})
            await comfyPage.workflow.loadWorkflow(
              'subgraphs/subgraph-with-promoted-text-widget'
            )
            await expect(promotedText()).toBeVisible()
          })

          await test.step('save a non-empty sentinel', async () => {
            await promotedText().fill(baseline)
            await expect(promotedText()).toHaveValue(baseline)

            await comfyPage.menu.topbar.saveWorkflow(savedWorkflow)

            // Control, proven from the saved artifact rather than a second app
            // boot: the sentinel really did reach the server, so a later empty
            // read cannot be a value that was never persisted in the first place.
            // This used to be a full reload. Two boots do not fit the chromium
            // project's 15s budget on a loaded CI shard, and the control never
            // needed a browser; reading the file is also stronger, because a
            // reload can be satisfied by a restored local draft.
            await expect.poll(savedArtifact).toContain(baseline)
          })

          await test.step('clear the text and save in place', async () => {
            await promotedText().fill('')
            await expect(promotedText()).toHaveValue('')

            // The workflow is already persisted, so this saves in place with no
            // overwrite prompt — unlike a second topbar Save, which reopens the
            // dialog. `executeCommand` resolves the command promise, which awaits
            // `workflowService.saveWorkflow()`, so the write has landed here.
            await comfyPage.command.executeCommand('Comfy.SaveWorkflow')

            // The clear reached the server too. If it were dropped as falsy, the
            // sentinel would still be in the artifact and this fails before the
            // reload, which localises the defect to the save rather than the load.
            await expect.poll(savedArtifact).not.toContain(baseline)
          })

          await test.step('reload and read the empty value', async () => {
            await comfyPage.workflow.reloadAndWaitForApp()

            await expect(promotedText()).toHaveValue('')
            const host = await comfyPage.nodeOps.getNodeRefById('11')
            await expect
              .poll(async () => (await host.getWidgetByName('text')).getValue())
              .toBe('')
          })
        })
      }
    )
  }

  test(
    'Legacy primitive proxy widgets migrate to host inputs without proxyWidgets round-trip',
    { tag: ['@vue-nodes'] },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-link-and-proxied-primitive'
      )

      await expect
        .poll(() => getPromotedWidgetCount(comfyPage, '2'))
        .toBeGreaterThan(1)

      const host = comfyPage.vueNodes.getNodeLocator('2')
      await expect(host.getByTestId(TestIds.widgets.widget)).toHaveCount(2)

      const beforeReload = await getPrimitiveFanoutSnapshot(comfyPage, '2')
      expect(beforeReload.hostWidgetNames).toContain('value')
      expect(beforeReload.primitiveOriginLinkCount).toBe(0)
      expect(beforeReload.primitiveOutputLinks ?? []).toEqual([])
      expect(beforeReload.serializedProperties).not.toHaveProperty(
        'proxyWidgets'
      )
      expect(beforeReload.serializedProperties).not.toHaveProperty(
        'proxyWidgetErrorQuarantine'
      )

      await comfyPage.subgraph.serializeAndReload()

      await expect(host.getByTestId(TestIds.widgets.widget)).toHaveCount(2)

      const afterReload = await getPrimitiveFanoutSnapshot(comfyPage, '2')
      expect(afterReload.interiorWidgetValues).toEqual(
        beforeReload.interiorWidgetValues
      )
      expect(
        afterReload.hostWidgetValues.find(
          (widget) => widget.sourceNodeId === '1'
        )?.value
      ).toBe(
        beforeReload.hostWidgetValues.find(
          (widget) => widget.sourceNodeId === '1'
        )?.value
      )
      expect(afterReload.primitiveOriginLinkCount).toBe(0)
      expect(afterReload.serializedProperties).not.toHaveProperty(
        'proxyWidgets'
      )
    }
  )

  test(
    'Multiple SubgraphNode hosts keep independent migrated widget values',
    { tag: ['@vue-nodes'] },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        PRIMITIVE_FANOUT_MULTI_HOST_WORKFLOW
      )

      const expectHostHasIndependentValues = async (
        hostId: string,
        stringValue: string,
        intValue: string
      ) => {
        const host = comfyPage.vueNodes.getNodeLocator(hostId)
        const widgets = host.getByTestId(TestIds.widgets.widget)
        await expect(widgets).toHaveCount(2)
        await expect(widgets.nth(0).locator('input').first()).toHaveValue(
          stringValue
        )
        await expect(widgets.nth(1).locator('input').first()).toHaveValue(
          intValue
        )
      }

      await expectHostHasIndependentValues('2', 'first-host', '11')
      await expectHostHasIndependentValues('12', 'second-host', '22')

      await comfyPage.subgraph.serializeAndReload()

      await expectHostHasIndependentValues('2', 'first-host', '11')
      await expectHostHasIndependentValues('12', 'second-host', '22')
    }
  )

  test(
    'Nested preview exposures render through serialized chain resolution',
    { tag: ['@vue-nodes'] },
    async ({ comfyPage }) => {
      test.setTimeout(45_000)
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-multiple-promoted-previews'
      )

      const nestedHostProperties = await getSerializedSubgraphNodeProperties(
        comfyPage,
        '8'
      )
      expect(nestedHostProperties).not.toHaveProperty('proxyWidgets')
      expect(nestedHostProperties.previewExposures).toEqual([
        expect.objectContaining({
          sourceNodeId: '6',
          sourcePreviewName: '$$canvas-image-preview'
        })
      ])

      const nestedSubgraphNode = comfyPage.vueNodes.getNodeLocator('8')
      await expect(nestedSubgraphNode).toBeVisible()
      await expect(nestedSubgraphNode.locator('.lg-node-widgets')).toHaveCount(
        0
      )

      await expect
        .poll(() => getPromotedWidgetNames(comfyPage, '8'))
        .toContain('$$canvas-image-preview')
    }
  )

  test(
    'Legacy unresolvable proxy entry is omitted and quarantined on save',
    { tag: ['@vue-nodes'] },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(UNRESOLVABLE_PROXY_WORKFLOW)

      const host = comfyPage.vueNodes.getNodeLocator('2')
      await expect(host).toBeVisible()
      await expect(host.getByText('missing_widget')).toHaveCount(0)

      await expect
        .poll(() => getPromotedWidgetNames(comfyPage, '2'))
        .not.toContain('missing_widget')

      const serializedProperties = await getSerializedSubgraphNodeProperties(
        comfyPage,
        '2'
      )
      expect(serializedProperties).not.toHaveProperty('proxyWidgets')
      expect(serializedProperties.proxyWidgetErrorQuarantine).toEqual([
        expect.objectContaining({
          originalEntry: ['9999', 'missing_widget'],
          reason: 'missingSourceNode',
          hostValue: 'quarantined-host-value'
        })
      ])
    }
  )

  test(
    'Promoted widget remains usable after serialize and reload',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-promoted-text-widget'
      )

      const beforeReload = comfyPage.vueNodes
        .getNodeLocator('11')
        .getByRole('textbox', { name: 'text' })
      await expect(beforeReload).toBeVisible()

      await comfyPage.subgraph.serializeAndReload()

      const afterReload = comfyPage.vueNodes
        .getNodeLocator('11')
        .getByRole('textbox', { name: 'text' })
      await expect(afterReload).toBeVisible()
    }
  )

  test('Compressed target_slot workflow boots into a usable promoted widget state', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow(
      'subgraphs/subgraph-compressed-target-slot'
    )

    await expect
      .poll(async () => {
        const widgets = await getPromotedWidgets(comfyPage, '2')
        return widgets.some(([, widgetName]) => widgetName === 'batch_size')
      })
      .toBe(true)
  })

  test('Duplicate ID remap workflow remains navigable after a full reload boot path', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

    await comfyPage.page.reload()
    await comfyPage.page.waitForFunction(() => !!window.app)
    await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

    const subgraphNode = await comfyPage.nodeOps.getNodeRefById('5')
    await subgraphNode.navigateIntoSubgraph()

    await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(true)

    await comfyPage.keyboard.press('Escape')

    await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(false)
  })

  test.describe('Deterministic proxyWidgets Hydrate', () => {
    test('proxyWidgets entries map to real interior node IDs after load', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-promoted-text-widget'
      )

      const widgets = await getPromotedWidgets(comfyPage, '11')
      expect(widgets.length).toBeGreaterThan(0)

      for (const [interiorNodeId] of widgets) {
        expect(Number(interiorNodeId)).toBeGreaterThan(0)
      }

      await expectPromotedWidgetsToResolveToInteriorNodes(
        comfyPage,
        '11',
        widgets
      )
    })

    test('proxyWidgets entries survive double round-trip without drift', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-three-promoted-widgets'
      )

      const initialWidgets = await getPromotedWidgets(comfyPage, '11')
      expect(initialWidgets.length).toBeGreaterThan(0)
      await expectPromotedWidgetsToResolveToInteriorNodes(
        comfyPage,
        '11',
        initialWidgets
      )

      await comfyPage.subgraph.serializeAndReload()

      const afterFirst = await getPromotedWidgets(comfyPage, '11')
      await expectPromotedWidgetsToResolveToInteriorNodes(
        comfyPage,
        '11',
        afterFirst
      )

      await comfyPage.subgraph.serializeAndReload()

      const afterSecond = await getPromotedWidgets(comfyPage, '11')
      await expectPromotedWidgetsToResolveToInteriorNodes(
        comfyPage,
        '11',
        afterSecond
      )

      expect(afterFirst).toEqual(initialWidgets)
      expect(afterSecond).toEqual(initialWidgets)
    })

    test('Compressed target_slot (-1) entries are hydrated to real IDs', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-compressed-target-slot'
      )

      const widgets = await getPromotedWidgets(comfyPage, '2')
      expect(widgets.length).toBeGreaterThan(0)

      for (const [interiorNodeId] of widgets) {
        expect(interiorNodeId).not.toBe('-1')
        expect(Number(interiorNodeId)).toBeGreaterThan(0)
      }

      await expectPromotedWidgetsToResolveToInteriorNodes(
        comfyPage,
        '2',
        widgets
      )
    })
  })

  test.describe('Legacy And Round-Trip Coverage', () => {
    test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

    test('Legacy -1 proxyWidgets entries are hydrated to concrete interior node IDs', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-compressed-target-slot'
      )

      const promotedWidgets = await getPromotedWidgets(comfyPage, '2')
      expect(promotedWidgets.length).toBeGreaterThan(0)
      expect(
        promotedWidgets.some(([interiorNodeId]) => interiorNodeId === '-1')
      ).toBe(false)
      expect(
        promotedWidgets.some(
          ([interiorNodeId, widgetName]) =>
            interiorNodeId !== '-1' && widgetName === 'batch_size'
        )
      ).toBe(true)
    })

    test(
      'Legacy -1 proxyWidgets entries restore correct widget value',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow(
          'subgraphs/subgraph-with-legacy-reordered-links'
        )
        const widthInput = comfyPage.vueNodes.getWidgetByName(
          'New Subgraph',
          'width'
        )
        await expect(widthInput).toBeVisible()
        await expect(widthInput).toHaveValue('512')
        const batchInput = comfyPage.vueNodes.getWidgetByName(
          'New Subgraph',
          'batch_size'
        )
        await expect(batchInput).toHaveValue('1')
      }
    )

    test('Promoted widgets survive serialize -> loadGraphData round-trip', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-promoted-text-widget'
      )

      const beforePromoted = await getPromotedWidgetNames(comfyPage, '11')
      expect(beforePromoted).toContain('text')

      await comfyPage.subgraph.serializeAndReload()

      const afterPromoted = await getPromotedWidgetNames(comfyPage, '11')
      expect(afterPromoted).toContain('text')

      const widgetCount = await getPromotedWidgetCount(comfyPage, '11')
      expect(widgetCount).toBeGreaterThan(0)
    })

    test('Multi-link input representative stays stable through save/reload', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-three-promoted-widgets'
      )

      const beforeSnapshot = await getPromotedWidgets(comfyPage, '11')
      expect(beforeSnapshot.length).toBeGreaterThan(0)

      await comfyPage.subgraph.serializeAndReload()

      const afterSnapshot = await getPromotedWidgets(comfyPage, '11')
      expect(afterSnapshot).toEqual(beforeSnapshot)
    })

    test('Cloning a subgraph node keeps promoted widget entries on original and clone', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-promoted-text-widget'
      )

      // Assert against the visible textbox the user sees, not the internal
      // graph/widget projection.
      const promotedTextWidgets = comfyPage.page.getByRole('textbox', {
        name: 'text',
        exact: true
      })
      await comfyExpect(promotedTextWidgets).toHaveCount(1)

      const originalNode = await comfyPage.nodeOps.getNodeRefById('11')
      const originalPos = await originalNode.getPosition()

      await comfyPage.page.mouse.move(originalPos.x + 16, originalPos.y + 16)
      await comfyPage.page.keyboard.down('Alt')
      try {
        await comfyPage.page.mouse.down()
        await comfyPage.page.mouse.move(originalPos.x + 72, originalPos.y + 72)
        await comfyPage.page.mouse.up()
      } finally {
        await comfyPage.page.keyboard.up('Alt')
      }

      await comfyExpect(promotedTextWidgets).toHaveCount(2)
    })

    test(
      'Cloning a subgraph node preserves edited promoted widget values on original and clone',
      { tag: ['@vue-nodes'] },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow(
          'subgraphs/subgraph-with-promoted-text-widget'
        )

        const editedValue = 'Edited prompt that must survive cloning'
        const originalTextbox = comfyPage.vueNodes
          .getNodeLocator('11')
          .getByRole('textbox', { name: 'text' })
        await expect(originalTextbox).toBeVisible()
        await expect(originalTextbox).toHaveValue('')
        await originalTextbox.fill(editedValue)

        const originalNode = await comfyPage.nodeOps.getNodeRefById('11')
        await originalNode.click('title')
        await comfyPage.clipboard.copy()
        await comfyPage.clipboard.paste()

        async function collectSubgraphNodeIds() {
          return comfyPage.page.evaluate(() => {
            const graph = window.app!.canvas.graph!
            return graph.nodes
              .filter(
                (n) =>
                  typeof n.isSubgraphNode === 'function' && n.isSubgraphNode()
              )
              .map((n) => String(n.id))
          })
        }

        await expect
          .poll(async () => (await collectSubgraphNodeIds()).length)
          .toBeGreaterThan(1)

        const subgraphNodeIds = await collectSubgraphNodeIds()
        for (const nodeId of subgraphNodeIds) {
          const textbox = comfyPage.vueNodes
            .getNodeLocator(nodeId)
            .getByRole('textbox', { name: 'text' })
          await expect(
            textbox,
            `node ${nodeId} promoted text widget reset to default after clone`
          ).toHaveValue(editedValue)
        }
      }
    )
  })

  test.describe('Duplicate ID Remapping', () => {
    test('All node IDs are globally unique after loading', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

      const result = await comfyPage.page.evaluate(() => {
        const graph = window.app!.canvas.graph!
        const allGraphs = [graph, ...graph.subgraphs.values()]
        const allIds = allGraphs
          .flatMap((g) => g._nodes)
          .map((n) => String(n.id))

        return { allIds, uniqueCount: new Set(allIds).size }
      })

      expect(result.uniqueCount).toBe(result.allIds.length)
      expect(result.allIds.length).toBeGreaterThanOrEqual(10)
    })

    test('Root graph node IDs are preserved as canonical', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

      const rootIds = await comfyPage.page.evaluate(() => {
        const graph = window.app!.canvas.graph!
        return graph._nodes.map((n) => Number(n.id)).sort((a, b) => a - b)
      })

      expect(rootIds).toEqual([1, 2, 5])
    })

    test('Promoted widget tuples are stable after full page reload boot path', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

      const beforeSnapshot =
        await comfyPage.subgraph.getHostPromotedTupleSnapshot()
      expect(beforeSnapshot.length).toBeGreaterThan(0)
      expect(
        beforeSnapshot.some(({ promotedWidgets }) => promotedWidgets.length > 0)
      ).toBe(true)

      await comfyPage.page.reload()
      await comfyPage.page.waitForFunction(() => !!window.app)
      await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

      await expect
        .poll(() => comfyPage.subgraph.getHostPromotedTupleSnapshot(), {
          timeout: 5_000
        })
        .toEqual(beforeSnapshot)
    })

    test('All links reference valid nodes in their graph', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

      const invalidLinks = await comfyPage.page.evaluate(() => {
        const graph = window.app!.canvas.graph!
        const labeledGraphs: [string, typeof graph][] = [
          ['root', graph],
          ...[...graph.subgraphs.entries()].map(
            ([id, sg]) => [`subgraph:${id}`, sg] as [string, typeof graph]
          )
        ]

        const SENTINEL_IDS = new Set(['-1', '-10', '-20'])
        const isSentinelNodeId = (id: number | string) =>
          SENTINEL_IDS.has(String(id))

        const checkEndpoint = (
          label: string,
          kind: 'origin_id' | 'target_id',
          id: NodeId,
          g: typeof graph
        ): string | null => {
          if (isSentinelNodeId(id)) return null
          if (!g.getNodeById(id)) {
            return `${label}: ${kind} ${id} invalid or not found`
          }
          return null
        }

        return labeledGraphs.flatMap(([label, g]) =>
          [...g.links.values()].flatMap((link) =>
            [
              checkEndpoint(label, 'origin_id', link.origin_id, g),
              checkEndpoint(label, 'target_id', link.target_id, g)
            ].filter((e): e is string => e !== null)
          )
        )
      })

      expect(invalidLinks).toEqual([])
    })

    test('Subgraph navigation works after ID remapping', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW)

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('5')
      await subgraphNode.navigateIntoSubgraph()

      await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(true)

      await comfyPage.keyboard.press('Escape')

      await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(false)
    })
  })

  test.describe(
    'Legacy Prefixed proxyWidget Normalization',
    { tag: ['@subgraph', '@widget', '@vue-nodes'] },
    () => {
      test('Loads without console warnings about failed widget resolution', async ({
        comfyPage
      }) => {
        const { warnings, dispose } = SubgraphHelper.collectConsoleWarnings(
          comfyPage.page
        )

        try {
          await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW, {
            nodes: {
              5: { properties: { proxyWidgets: [['6', '6: 3: string_a']] } }
            }
          })

          comfyExpect(warnings).toEqual([])
        } finally {
          dispose()
        }
      })

      test('Legacy-prefixed promoted widget renders with the normalized label after load', async ({
        comfyPage
      }) => {
        await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW, {
          nodes: {
            5: { properties: { proxyWidgets: [['6', '6: 3: string_a']] } }
          }
        })

        const outerNode = comfyPage.vueNodes.getNodeLocator('5')
        await expect(outerNode).toBeVisible()

        const textarea = outerNode
          .getByRole('textbox', { name: 'string_a' })
          .first()
        await expect(textarea).toBeVisible()
        await expect(textarea).toBeDisabled()
      })

      test('No legacy-prefixed or disconnected widgets remain on the node', async ({
        comfyPage
      }) => {
        await comfyPage.workflow.loadWorkflow(DUPLICATE_IDS_WORKFLOW, {
          nodes: {
            5: { properties: { proxyWidgets: [['6', '6: 3: string_a']] } }
          }
        })

        const outerNode = comfyPage.vueNodes.getNodeLocator('5')
        await expect(outerNode).toBeVisible()

        const widgetRows = outerNode.getByTestId(TestIds.widgets.widget)
        await expect(widgetRows).toHaveCount(2)
        await expect(widgetRows.first()).not.toContainText('6: 3:')
        await expect(widgetRows.nth(1)).not.toContainText('6: 3:')
      })
    }
  )
})
