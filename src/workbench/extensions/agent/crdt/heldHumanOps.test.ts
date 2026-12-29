import type { Op } from '@comfyorg/comfy-multi-player'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
async function loadPage() {
  vi.resetModules()
  return import('./heldHumanOps')
}

const op = (opId: string, baseVersion = 4): Op =>
  ({
    op: 'delete_node',
    path: [],
    node_id: '7',
    removed_links: [],
    op_id: opId,
    actor: 'human:user:tab-0',
    base_version: baseVersion,
    stamp: [baseVersion, 'human:user:tab-0'],
  }) as unknown as Op

describe('heldHumanOps', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })

  it('hands a reloaded page the ops the last page held, once', async () => {
    const before = await loadPage()
    before.recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: 3, ops: [op('a1')] }]]]),
    )

    const after = await loadPage()
    expect(after.takeHeldHumanOpsAtLoad('wf-b')).toEqual([])
    expect(after.takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [op('a1')] },
    ])
    expect(after.takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })

  it('forgets a disposed recorder rather than handing its ops on', async () => {
    const page = await loadPage()
    page.recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: null, ops: [op('a1')] }]]]),
    )
    page.forgetHeldHumanOpsRecorder('tab-0')

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288702
  it('keeps the earlier page ops when the reloaded page records a newer edit first', async () => {
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: 3, ops: [op('a1')] }]]]),
    )
    // Reloaded, and edited before the host confirmed the subscription.
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: null, ops: [op('b1', 5)] }]]]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [op('a1')] },
      { lineageSeq: null, ops: [op('b1', 5)] },
    ])
  })

  it('combines entries of one lineage in order, each op once', async () => {
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: 3, ops: [op('a1'), op('a2', 5)] }]]]),
    )
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: 3, ops: [op('a2', 5), op('a3', 6)] }]]]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [op('a1'), op('a2', 5), op('a3', 6)] },
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288734
  it('forgets loaded and recorded holds at an identity change', async () => {
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: 3, ops: [op('a1')] }]]]),
    )
    const page = await loadPage()
    page.recordHeldHumanOps(
      'tab-0',
      new Map([['wf-b', [{ lineageSeq: 2, ops: [op('b1')] }]]]),
    )
    page.forgetAllHeldHumanOps()

    expect(page.takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
    const next = await loadPage()
    expect(next.takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
    expect(next.takeHeldHumanOpsAtLoad('wf-b')).toEqual([])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288722
  it('saves the other documents when one entry cannot be serialized', async () => {
    const unserializable = {
      ...op('bad'),
      toJSON() {
        throw new Error('cannot serialize')
      },
    } as unknown as Op
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([
        ['wf-a', [{ lineageSeq: 3, ops: [unserializable] }]],
        ['wf-b', [{ lineageSeq: 3, ops: [op('b1')] }]],
      ]),
    )

    const next = await loadPage()
    expect(next.takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
    expect(next.takeHeldHumanOpsAtLoad('wf-b')).toEqual([
      { lineageSeq: 3, ops: [op('b1')] },
    ])
  })

  it('holds a stored op that carries its whole envelope', async () => {
    sessionStorage.setItem(
      'Comfy.Agent.HeldHumanOps',
      JSON.stringify({ 'wf-a': [{ lineageSeq: 3, ops: [op('a1')] }] }),
    )
    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [op('a1')] },
    ])
  })

  it.for([
    'not json',
    'null',
    '{ "wf-a": { "lineageSeq": 3, "ops": [{ "op_id": "a1" }] } }',
    '{ "wf-a": { "lineageSeq": "3", "ops": [] } }',
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437835
    '{ "wf-a": [{ "lineageSeq": 3, "ops": [{ "op": "delete_node", "op_id": "a1", "actor": "human:user:tab-0", "base_version": 4 }] }] }',
    '{ "wf-a": [{ "lineageSeq": 3, "ops": [{ "op": "delete_node", "op_id": "a1", "actor": "human:user:tab-0", "base_version": 4, "stamp": [4] }] }] }',
  ])('holds nothing for a stored %s', async (stored) => {
    sessionStorage.setItem('Comfy.Agent.HeldHumanOps', stored)
    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })

  it('drops a stored op whose path is not an array of ids', async () => {
    const before = await loadPage()
    before.recordHeldHumanOps(
      'tab-0',
      new Map([
        [
          'wf-a',
          [
            {
              lineageSeq: 3,
              ops: [{ ...op('a1'), path: '1' } as unknown as Op],
            },
          ],
        ],
      ]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#pullrequestreview-6543670378
  it.for([
    { label: 'numeric', path: [1] },
    { label: 'mixed', path: ['1', 2] },
    { label: 'null', path: null },
  ])('keeps a stored op with a $label path', async ({ path }) => {
    const stored = { ...op('a1'), path } as unknown as Op
    const before = await loadPage()
    before.recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', [{ lineageSeq: 3, ops: [stored] }]]]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [stored] },
    ])
  })

  it('drops a stored op whose path holds a non-integer id', async () => {
    const before = await loadPage()
    before.recordHeldHumanOps(
      'tab-0',
      new Map([
        [
          'wf-a',
          [
            {
              lineageSeq: 3,
              ops: [{ ...op('a1'), path: [1.5] } as unknown as Op],
            },
          ],
        ],
      ]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })
})
