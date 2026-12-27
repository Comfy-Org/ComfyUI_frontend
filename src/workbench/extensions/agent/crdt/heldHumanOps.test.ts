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
      new Map([['wf-a', { lineageSeq: 3, ops: [op('a1')] }]]),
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
      new Map([['wf-a', { lineageSeq: null, ops: [op('a1')] }]]),
    )
    page.forgetHeldHumanOpsRecorder('tab-0')

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288702
  it('keeps the earlier page ops when the reloaded page records a newer edit first', async () => {
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', { lineageSeq: 3, ops: [op('a1')] }]]),
    )
    // Reloaded, and edited before the host confirmed the subscription.
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', { lineageSeq: null, ops: [op('b1', 5)] }]]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [op('a1')] },
      { lineageSeq: null, ops: [op('b1', 5)] },
    ])
  })

  it('combines entries of one lineage in order, each op once', async () => {
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', { lineageSeq: 3, ops: [op('a1'), op('a2', 5)] }]]),
    )
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', { lineageSeq: 3, ops: [op('a2', 5), op('a3', 6)] }]]),
    )

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([
      { lineageSeq: 3, ops: [op('a1'), op('a2', 5), op('a3', 6)] },
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288734
  it('forgets loaded and recorded holds at an identity change', async () => {
    ;(await loadPage()).recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', { lineageSeq: 3, ops: [op('a1')] }]]),
    )
    const page = await loadPage()
    page.recordHeldHumanOps(
      'tab-0',
      new Map([['wf-b', { lineageSeq: 2, ops: [op('b1')] }]]),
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
        ['wf-a', { lineageSeq: 3, ops: [unserializable] }],
        ['wf-b', { lineageSeq: 3, ops: [op('b1')] }],
      ]),
    )

    const next = await loadPage()
    expect(next.takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
    expect(next.takeHeldHumanOpsAtLoad('wf-b')).toEqual([
      { lineageSeq: 3, ops: [op('b1')] },
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429273
  // Restoration measures each op's stamp; a stored op without a well-formed
  // one must be refused here, before the entry is taken out of storage.
  const { stamp: _stamp, ...unstamped } = op('a2') as unknown as Record<
    string,
    unknown
  >
  it.for([
    ['a missing stamp', unstamped],
    ['a null stamp', { ...unstamped, stamp: null }],
    ['a one-element stamp', { ...unstamped, stamp: [4] }],
    ['a string counter', { ...unstamped, stamp: ['4', 'human:user:tab-0'] }],
    ['a numeric actor', { ...unstamped, stamp: [4, 7] }],
  ] as const)(
    'drops a stored entry whose op has %s and keeps the others',
    async ([, malformed]) => {
      sessionStorage.setItem(
        'Comfy.Agent.HeldHumanOps',
        JSON.stringify({
          'wf-a': [{ lineageSeq: 3, ops: [op('a1'), malformed] }],
          'wf-b': [{ lineageSeq: 3, ops: [op('b1')] }],
        }),
      )

      const page = await loadPage()
      expect(page.takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
      expect(page.takeHeldHumanOpsAtLoad('wf-b')).toEqual([
        { lineageSeq: 3, ops: [op('b1')] },
      ])
    },
  )

  it.for([
    'not json',
    'null',
    '{ "wf-a": { "lineageSeq": 3, "ops": [{ "op_id": "a1" }] } }',
    '{ "wf-a": { "lineageSeq": "3", "ops": [] } }',
  ])('holds nothing for a stored %s', async (stored) => {
    sessionStorage.setItem('Comfy.Agent.HeldHumanOps', stored)
    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toEqual([])
  })
})
