import type { Op } from '@comfyorg/comfy-multi-player'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import type { GraphOperation } from './graphOperations'
import type { OpsResultView } from './opSender'
import { createRefusedWidgetWrites } from './refusedWidgetWrites'

const WORKFLOW = 'wf-1'

type SetWidget = Extract<GraphOperation, { op: 'set_widget' }>

const SEED_WRITE: SetWidget = {
  op: 'set_widget',
  node_id: 3,
  widget: 'seed',
  value: 5,
}

const INTERIOR_WRITE: SetWidget = {
  op: 'set_widget',
  node_id: 3,
  widget: 'seed',
  value: 5,
  path: ['10', '3'],
  inner_widget: 'seed',
}

const SEED = fromPartial<Op>({ ...SEED_WRITE, op_id: 'op-seed' })
const INTERIOR_SEED = fromPartial<Op>({
  ...INTERIOR_WRITE,
  op_id: 'op-interior',
})

function refused(op: Op, code: string, index = 0): OpsResultView {
  return {
    ok: false,
    seq: 1,
    applied: [],
    skipped: [],
    lwwDropped: [],
    failed: { index, op_id: op.op_id, code, message: code },
  }
}

function withoutBase(op: Op): SetWidget {
  return op === INTERIOR_SEED ? INTERIOR_WRITE : SEED_WRITE
}

describe('createRefusedWidgetWrites', () => {
  it('blocks the refused node and widget for the same workflow only', () => {
    const writes = createRefusedWidgetWrites()
    writes.record(WORKFLOW, [SEED], refused(SEED, 'unknown_widget'))

    expect(writes.refuses(WORKFLOW, withoutBase(SEED))).toBe(true)
    expect(writes.refuses(WORKFLOW, { ...withoutBase(SEED), value: 9 })).toBe(
      true,
    )
    expect(writes.refuses('wf-2', withoutBase(SEED))).toBe(false)
    expect(writes.refuses(null, withoutBase(SEED))).toBe(false)
  })

  it('keeps a top-level write and a subgraph-interior write on the same node id apart', () => {
    const writes = createRefusedWidgetWrites()
    writes.record(
      WORKFLOW,
      [INTERIOR_SEED],
      refused(INTERIOR_SEED, 'opaque_widgets'),
    )

    expect(writes.refuses(WORKFLOW, withoutBase(INTERIOR_SEED))).toBe(true)
    expect(writes.refuses(WORKFLOW, withoutBase(SEED))).toBe(false)
  })

  it('blocks only the refused value for widget_out_of_range', () => {
    const writes = createRefusedWidgetWrites()
    writes.record(WORKFLOW, [SEED], refused(SEED, 'widget_out_of_range'))

    expect(writes.refuses(WORKFLOW, withoutBase(SEED))).toBe(true)
    expect(writes.refuses(WORKFLOW, { ...withoutBase(SEED), value: 9 })).toBe(
      false,
    )
  })

  it('finds the refused op by index when the host sends no op id', () => {
    const writes = createRefusedWidgetWrites()
    const result = refused(SEED, 'unknown_widget')
    writes.record(WORKFLOW, [SEED], {
      ...result,
      failed: { index: 0, code: 'unknown_widget', message: '' },
    })

    expect(writes.refuses(WORKFLOW, withoutBase(SEED))).toBe(true)
  })

  it('ignores refusals that are not about the widget, and non-widget ops', () => {
    const writes = createRefusedWidgetWrites()
    writes.record(WORKFLOW, [SEED], refused(SEED, 'malformed_op'))
    const add = fromPartial<Op>({
      op: 'add_node',
      op_id: 'op-add',
      node_id: 3,
      class_type: 'X',
      pos: [0, 0],
    })
    writes.record(WORKFLOW, [add], refused(add, 'unknown_widget'))

    expect(writes.refuses(WORKFLOW, withoutBase(SEED))).toBe(false)
  })

  it('forgets one workflow or all of them on clear', () => {
    const writes = createRefusedWidgetWrites()
    writes.record(WORKFLOW, [SEED], refused(SEED, 'unknown_widget'))
    writes.record('wf-2', [SEED], refused(SEED, 'unknown_widget'))

    writes.clear(WORKFLOW)
    expect(writes.refuses(WORKFLOW, withoutBase(SEED))).toBe(false)
    expect(writes.refuses('wf-2', withoutBase(SEED))).toBe(true)

    writes.clear()
    expect(writes.refuses('wf-2', withoutBase(SEED))).toBe(false)
  })
})
