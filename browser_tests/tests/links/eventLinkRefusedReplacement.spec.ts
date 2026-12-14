import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'

// Source: Comfy-Org/ComfyUI_frontend#25449 review finding "Preserve the
// existing event link when the replacement is refused".
interface Rig {
  sourceId: NodeId
  oldTargetId: NodeId
  newTargetId: NodeId
  badTargetId: NodeId
}

async function buildRig(comfyPage: ComfyPage): Promise<Rig> {
  return comfyPage.page.evaluate(() => {
    const LG = window.LiteGraph!
    const graph = window.app!.graph
    LG.allow_multi_output_for_events = false

    const make = (title: string, type: string | number, input: boolean) => {
      const node = new LG.LGraphNode(title)
      if (input) node.addInput('in', type)
      else node.addOutput('out', type)
      graph.add(node)
      return node
    }
    const source = make('Event source', LG.EVENT, false)
    const oldTarget = make('Old target', LG.ACTION, true)
    const newTarget = make('New target', LG.ACTION, true)
    const badTarget = make('Clip target', 'CLIP', true)
    source.connect(0, oldTarget, 0)
    return {
      sourceId: source.id,
      oldTargetId: oldTarget.id,
      newTargetId: newTarget.id,
      badTargetId: badTarget.id
    }
  })
}

function connectById(comfyPage: ComfyPage, rig: Rig, targetId: NodeId) {
  return comfyPage.page.evaluate(
    ([sourceId, target]) => {
      const graph = window.app!.graph
      const source = graph.getNodeById(sourceId)!
      return source.connect(0, target, 0)?.target_id ?? null
    },
    [rig.sourceId, targetId] as const
  )
}

function linkedTargets(comfyPage: ComfyPage, rig: Rig) {
  return comfyPage.page.evaluate((sourceId) => {
    const graph = window.app!.graph
    const source = graph.getNodeById(sourceId)!
    return (source.outputs[0].links ?? []).map((id) =>
      String(graph.links.get(id)?.target_id)
    )
  }, rig.sourceId)
}

test.describe('Single-link event output', { tag: ['@canvas'] }, () => {
  test('keeps the existing link when a replacement target is refused', async ({
    comfyPage
  }) => {
    const rig = await buildRig(comfyPage)
    await expect
      .poll(() => linkedTargets(comfyPage, rig))
      .toEqual([rig.oldTargetId])

    expect(await connectById(comfyPage, rig, rig.badTargetId)).toBeNull()

    await expect
      .poll(() => linkedTargets(comfyPage, rig))
      .toEqual([rig.oldTargetId])
  })

  test('still replaces the link when the replacement is valid', async ({
    comfyPage
  }) => {
    const rig = await buildRig(comfyPage)

    expect(await connectById(comfyPage, rig, rig.newTargetId)).toBe(
      rig.newTargetId
    )

    await expect
      .poll(() => linkedTargets(comfyPage, rig))
      .toEqual([rig.newTargetId])
  })
})
