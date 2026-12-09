import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { ref } from 'vue'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createComfyExtApiHost } from '@/platform/extApi/hostAdapter'
import { getExtensionNodeId } from '@/platform/extApi/nodeIdentity'
import { documentUidForGraphId } from '@/platform/extApi/registryAccess'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { NodeOverlayService } from '@/platform/extApi/types'
import { app } from '@/scripts/app'
import { nodeBadges } from '@/systems/badgeSystem'
import { nodeStatusProgress } from '@/systems/nodeStatus'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

function statusRows(node: LGraphNode) {
  return nodeBadges(node).flatMap((row) =>
    row.kind === 'status' ? [{ level: row.level, text: row.text }] : []
  )
}

function addDemoNode() {
  const node = new LGraphNode('Demo')
  app.rootGraph.add(node)
  return {
    node,
    docUid: documentUidForGraphId(app.rootGraph.id),
    nodeId: getExtensionNodeId(app.rootGraph, node)
  }
}

describe('ctx.nodes on the host adapter', () => {
  it('shows a status and a progress in the node badges, and clears them when the pack goes', async () => {
    const { node, docUid, nodeId } = addDemoNode()
    const runtime = createExtensionRuntime(createComfyExtApiHost())
    onTestFinished(() => runtime.dispose())

    const activation = await runtime.activatePack('status-pack', (ctx) => {
      ctx.nodes.setStatus(docUid, nodeId, {
        level: 'warning',
        text: 'Missing LoRA'
      })
      ctx.nodes.setProgress(docUid, nodeId, 1.5)
    })

    expect(statusRows(node)).toEqual([
      { level: 'warning', text: 'Missing LoRA' }
    ])
    expect(nodeStatusProgress(node)).toBe(1)

    if (activation.ok) activation.dispose()

    expect(statusRows(node)).toEqual([])
    expect(nodeStatusProgress(node)).toBeUndefined()
  })

  it('clears only the nodes still showing its status or progress when the pack goes', async () => {
    const shown = addDemoNode()
    const cleared = addDemoNode()
    const runtime = createExtensionRuntime(createComfyExtApiHost())
    onTestFinished(() => runtime.dispose())
    const activation = await runtime.activatePack('status-pack', (ctx) => {
      for (const { docUid, nodeId } of [shown, cleared]) {
        ctx.nodes.setStatus(docUid, nodeId, { level: 'info', text: 'Busy' })
        ctx.nodes.setProgress(docUid, nodeId, 0.5)
      }
      ctx.nodes.setStatus(cleared.docUid, cleared.nodeId, null)
      ctx.nodes.setProgress(cleared.docUid, cleared.nodeId, null)
    })
    const shownRedraw = vi.spyOn(shown.node, 'setDirtyCanvas')
    const clearedRedraw = vi.spyOn(cleared.node, 'setDirtyCanvas')

    if (activation.ok) activation.dispose()

    expect(statusRows(shown.node)).toEqual([])
    expect(nodeStatusProgress(shown.node)).toBeUndefined()
    expect(shownRedraw).toHaveBeenCalled()
    expect(clearedRedraw).not.toHaveBeenCalled()
  })

  it('ignores a status and a progress set after the pack goes', async () => {
    const { node, docUid, nodeId } = addDemoNode()
    const runtime = createExtensionRuntime(createComfyExtApiHost())
    onTestFinished(() => runtime.dispose())
    const nodes = await new Promise<NodeOverlayService>((resolve) => {
      void runtime.activatePack('status-pack', (ctx) => resolve(ctx.nodes))
    })

    runtime.deactivatePack('status-pack')
    nodes.setStatus(docUid, nodeId, { level: 'info', text: 'Too late' })
    nodes.setProgress(docUid, nodeId, 0.5)

    expect(statusRows(node)).toEqual([])
    expect(nodeStatusProgress(node)).toBeUndefined()
  })

  it.for([Number.NaN, Number.POSITIVE_INFINITY])(
    'clears the progress when it is set to %s',
    async (fraction) => {
      const { node, docUid, nodeId } = addDemoNode()
      const runtime = createExtensionRuntime(createComfyExtApiHost())
      onTestFinished(() => runtime.dispose())

      const activation = await runtime.activatePack('status-pack', (ctx) => {
        ctx.nodes.setProgress(docUid, nodeId, 0.5)
        ctx.nodes.setProgress(docUid, nodeId, fraction)
      })

      expect(nodeStatusProgress(node)).toBeUndefined()
      if (activation.ok) activation.dispose()
    }
  )

  it('clears a status a prompt transform set when the pack goes', async () => {
    const { node, docUid, nodeId } = addDemoNode()
    const runtime = createExtensionRuntime(createComfyExtApiHost())
    onTestFinished(() => runtime.dispose())
    const activation = await runtime.activatePack('transform-pack', () => {})

    runtime
      .createPromptTransformContext(
        activation.packId,
        docUid,
        new AbortController().signal
      )
      .present.setStatus(nodeId, { level: 'info', text: 'From a transform' })

    expect(statusRows(node)).toEqual([
      { level: 'info', text: 'From a transform' }
    ])

    if (activation.ok) activation.dispose()

    expect(statusRows(node)).toEqual([])
  })

  it.for([
    { case: 'a status with no text', status: { level: 'warning' } },
    { case: 'a bare string', status: 'Missing LoRA' },
    { case: 'an unknown level', status: { level: 'fatal', text: 'Boom' } }
  ])('refuses $case without throwing, and reports it', async ({ status }) => {
    const { node, docUid, nodeId } = addDemoNode()
    const host = createComfyExtApiHost()
    const reportFailure = vi.spyOn(host, 'reportFailure')
    const runtime = createExtensionRuntime(host)
    onTestFinished(() => runtime.dispose())

    const activation = await runtime.activatePack('status-pack', (ctx) => {
      ctx.nodes.setStatus(docUid, nodeId, status as never)
    })

    expect(activation.ok).toBe(true)
    expect(statusRows(node)).toEqual([])
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith(
      'status-pack',
      'nodes.setStatus',
      expect.any(TypeError)
    )
  })
})
