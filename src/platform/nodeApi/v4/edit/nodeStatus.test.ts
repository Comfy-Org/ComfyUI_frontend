import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type { ComfyHandles, PackHandle } from '@/platform/nodeApi/v4/types'
import { expectRefusal } from '@/platform/nodeApi/v4/__tests__/refusal'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'
import { installNodeBadges } from '@/systems/badgeSystem'
import { NODE_STATUS_TEXT_LIMIT } from '@/systems/nodeStatus'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

function drawnTexts(node: LGraphNode): string[] {
  const context = createMockCanvasRenderingContext2D()
  node.drawBadges(context)
  return vi
    .mocked(context.fillText)
    .mock.calls.map(([text]) => text)
    .filter((text) => text !== `#${node.id}`)
}

function drawnProgress(node: LGraphNode): number | undefined {
  const context = createMockCanvasRenderingContext2D()
  node.drawProgressBar(context)
  const call = vi.mocked(context.fillRect).mock.calls.at(0)
  return call && call[2] / node.width
}

describe('node status and progress', () => {
  let graph: LGraph
  let comfy: ComfyHandles
  let packId: PackHandle
  let otherPack: PackHandle

  beforeEach(() => {
    onTestFinished(installNodeBadges())
    graph = new LGraph()
    const api = createComfyApi({ getGraph: () => graph })
    ;({ comfy } = api)
    packId = registerTestPack(api)
    otherPack = registerTestPack(api, {
      segment: 'other-pack',
      id: 'other-pack',
      version: '1.0.0'
    })
  })

  function add() {
    const node = new LGraphNode('Node', 'TestNode')
    graph.add(node)
    const handle = comfy.graph.node(String(node.id))
    assert(handle)
    return { node, handle }
  }

  it('draws the pack’s status on the classic canvas, one per pack, and clears it with null', () => {
    const { node, handle } = add()

    expect(handle.setStatus(packId, 'info', 'Cached')).toBe(true)
    handle.setStatus(otherPack, 'error', 'Missing model')
    handle.setStatus(packId, 'warning', 'Stale')
    expect(drawnTexts(node)).toEqual(['Stale', 'Missing model'])

    handle.setStatus(packId, 'warning', null)

    expect(drawnTexts(node)).toEqual(['Missing model'])
  })

  it('cuts a long status on the badge', () => {
    const { node, handle } = add()

    handle.setStatus(packId, 'info', 'z'.repeat(40))

    const [text] = drawnTexts(node)
    expect(Array.from(text)).toHaveLength(NODE_STATUS_TEXT_LIMIT)
  })

  it.for([
    ['a level the host has no style for', ['success', 'x']],
    ['text that is not text', ['info', 5]],
    ['no level', [undefined, 'x']]
  ] as const)('refuses %s', ([, [level, text]]) => {
    const { handle } = add()

    expectRefusal(
      () => Reflect.apply(handle.setStatus, handle, [packId, level, text]),
      'setStatus'
    )
  })

  it('refuses an id registerPack did not give', () => {
    const { handle } = add()

    expectRefusal(
      () =>
        handle.setStatus({ id: 'test-pack', version: '1.0.0' }, 'info', 'x'),
      'setStatus'
    )
  })

  it('answers false on a removed node', () => {
    const { node, handle } = add()
    graph.remove(node)

    expect(handle.setStatus(packId, 'info', 'x')).toBe(false)
    expect(handle.setProgress(packId, 0.5)).toBe(false)
  })

  it('draws the pack’s progress on the node’s bar, and a running node’s own over it', () => {
    const { node, handle } = add()

    expect(handle.setProgress(packId, 0.25)).toBe(true)
    expect(drawnProgress(node)).toBe(0.25)

    node.progress = 0.75
    expect(drawnProgress(node)).toBe(0.75)

    node.progress = undefined
    handle.setProgress(packId, null)
    expect(drawnProgress(node)).toBeUndefined()
  })

  it.for([-0.1, 1.5, Number.NaN, '0.5'])(
    'refuses a progress of %j',
    (fraction) => {
      const { handle } = add()

      expectRefusal(
        () => Reflect.apply(handle.setProgress, handle, [packId, fraction]),
        'setProgress'
      )
    }
  )

  it('has no addBadge: no overlays of a pack’s own', () => {
    const { handle } = add()

    expect(handle).not.toHaveProperty('addBadge')
  })
})
