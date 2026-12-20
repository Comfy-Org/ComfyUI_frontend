import { expect } from '@playwright/test'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

test.describe('Graph', { tag: ['@smoke', '@canvas'] }, () => {
  test('Fix link input slots after the input order is swapped', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('inputs/input_order_swap')
    await expect
      .poll(() =>
        comfyPage.page.evaluate((linkId) => {
          const graph = window.app!.graph
          const link = graph.links.get(linkId)
          if (!link) return null
          const target = graph.getNodeById(link.target_id)
          const input = target?.inputs[link.target_slot]
          return {
            inputName: input?.name,
            inputLinkId: target?.getInputLink(link.target_slot)?.id,
          }
        }, toLinkId(1)),
      )
      .toEqual({ inputName: 'text', inputLinkId: toLinkId(1) })
  })

  test('Validate workflow links', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting('Comfy.Validation.Workflows', true)
    await comfyPage.workflow.loadWorkflow('links/bad_link')
    await expect(comfyPage.toast.visibleToasts).toHaveCount(2)
  })

  test('Deduplicates links without breaking connections on slot-drift workflow', async ({
    comfyPage,
  }) => {
    await test.step('Load workflow with slot-drifted duplicate links', async () => {
      await comfyPage.workflow.loadWorkflow('links/duplicate_links_slot_drift')
    })

    const nodeIds = {
      switchCfg: toNodeId(120),
      ksampler85: toNodeId(85),
      ksampler86: toNodeId(86),
    } as const

    function evaluateGraph() {
      return comfyPage.page.evaluate((nodeIds) => {
        function findCfgInputByNameSinceWidgetConversionShiftsSlots<
          T extends { name: string },
        >(inputs: readonly T[]) {
          return inputs.find((input) => input.name === 'cfg')
        }

        function isLinkValid(
          links: ReadonlyMap<unknown, unknown>,
          linkId: unknown,
        ) {
          return linkId != null && links.has(linkId)
        }

        function countDuplicateLinks(
          links: Iterable<{ origin_id: unknown; target_id: unknown }>,
          originId: string,
          targetId: string,
        ) {
          return [...links].filter(
            (link) =>
              String(link.origin_id) === originId &&
              String(link.target_id) === targetId,
          ).length
        }

        const graph = window.app!.graph
        const subgraph = graph.subgraphs.values().next().value
        if (!subgraph) return { error: 'No subgraph found' }

        const switchCfg = subgraph.getNodeById(nodeIds.switchCfg)
        const ksampler85 = subgraph.getNodeById(nodeIds.ksampler85)
        const ksampler86 = subgraph.getNodeById(nodeIds.ksampler86)
        if (!switchCfg || !ksampler85 || !ksampler86)
          return { error: 'Required nodes not found' }

        const cfgInput85 = findCfgInputByNameSinceWidgetConversionShiftsSlots(
          ksampler85.inputs,
        )
        const cfgInput86 = findCfgInputByNameSinceWidgetConversionShiftsSlots(
          ksampler86.inputs,
        )
        const cfg85Linked = cfgInput85?.link != null
        const cfg86Linked = cfgInput86?.link != null

        return {
          cfg85Linked,
          cfg86Linked,
          cfg85LinkValid: isLinkValid(subgraph.links, cfgInput85?.link),
          cfg86LinkValid: isLinkValid(subgraph.links, cfgInput86?.link),
          cfg85LinkId: cfgInput85?.link ?? null,
          cfg86LinkId: cfgInput86?.link ?? null,
          switchOutputLinkIds: [...(switchCfg.outputs[0]?.links ?? [])],
          switchOutputLinkCount: switchCfg.outputs[0]?.links?.length ?? 0,
          cfgLinkToNode85Count: countDuplicateLinks(
            subgraph.links.values(),
            '120',
            '85',
          ),
        }
      }, nodeIds)
    }

    await test.step('Verify duplicate links are removed without breaking connections', async () => {
      await expect(async () => {
        const r = await evaluateGraph()
        expect(r).toEqual(
          expect.objectContaining({
            cfg85Linked: true,
            cfg86Linked: true,
            cfg85LinkValid: true,
            cfg86LinkValid: true,
            switchOutputLinkCount: 2,
            cfgLinkToNode85Count: 1,
            switchOutputLinkIds: expect.arrayContaining([
              r.cfg85LinkId,
              r.cfg86LinkId,
            ]),
          }),
        )
      }).toPass({ timeout: 5000 })
    })
  })
})
