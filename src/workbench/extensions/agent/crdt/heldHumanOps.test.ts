import type { Op } from '@comfyorg/comfy-multi-player'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
async function loadPage() {
  vi.resetModules()
  return import('./heldHumanOps')
}

const op = (opId: string): Op =>
  ({
    op: 'delete_node',
    path: [],
    node_id: '7',
    removed_links: [],
    op_id: opId,
    actor: 'human:user:tab-0',
    base_version: 4,
    stamp: [4, 'human:user:tab-0'],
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
    expect(after.takeHeldHumanOpsAtLoad('wf-b')).toBeUndefined()
    expect(after.takeHeldHumanOpsAtLoad('wf-a')).toEqual({
      lineageSeq: 3,
      ops: [op('a1')],
    })
    expect(after.takeHeldHumanOpsAtLoad('wf-a')).toBeUndefined()
    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toBeUndefined()
  })

  it('forgets a disposed recorder rather than handing its ops on', async () => {
    const page = await loadPage()
    page.recordHeldHumanOps(
      'tab-0',
      new Map([['wf-a', { lineageSeq: null, ops: [op('a1')] }]]),
    )
    page.forgetHeldHumanOpsRecorder('tab-0')

    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toBeUndefined()
  })

  it.for([
    'not json',
    'null',
    '{ "wf-a": { "lineageSeq": 3, "ops": [{ "op_id": "a1" }] } }',
    '{ "wf-a": { "lineageSeq": "3", "ops": [] } }',
  ])('holds nothing for a stored %s', async (stored) => {
    sessionStorage.setItem('Comfy.Agent.HeldHumanOps', stored)
    expect((await loadPage()).takeHeldHumanOpsAtLoad('wf-a')).toBeUndefined()
  })
})
