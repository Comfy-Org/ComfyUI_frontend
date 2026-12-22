import { describe, expect, it } from 'vitest'

import { encodeBase64, parseServerDocFrame } from './docFrameClient'

const updateFrame = (seq: unknown) => ({
  type: 'doc_update',
  data: {
    v: 1,
    workflow_id: 'wf-1',
    seq,
    lineage_seq: 1,
    update_b64: encodeBase64(new Uint8Array([1])),
  },
})

const awarenessFrame = (expiresAt: unknown) => ({
  type: 'awareness',
  data: {
    v: 1,
    workflow_id: 'wf-1',
    actor: 'human:user:tab-a',
    expires_at: expiresAt,
  },
})

const sequencedFrame = (
  type: 'doc_subscribed' | 'doc_reset',
  seq: unknown,
) => ({
  type,
  data: {
    v: 1,
    workflow_id: 'wf-1',
    seq,
    ...(type === 'doc_subscribed' && { ok: true }),
    ...(type === 'doc_reset' && { lineage_seq: seq }),
  },
})

function unsequencedSubscribedFrame() {
  return {
    type: 'doc_subscribed',
    data: { v: 1, workflow_id: 'wf-1', ok: true },
  }
}

const docOpsResultFrame = (seq?: unknown) => ({
  type: 'doc_ops_result',
  data: {
    v: 1,
    workflow_id: 'wf-1',
    ok: true,
    applied: [],
    skipped: [],
    ...(seq !== undefined && { seq }),
  },
})

describe('doc frame numeric domains', () => {
  it.for([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN])(
    'rejects an invalid doc_update seq: %s',
    (seq) => {
      expect(parseServerDocFrame(updateFrame(seq))).toBeNull()
    },
  )

  it.for([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN])(
    'rejects an invalid awareness expiry: %s',
    (expiresAt) => {
      expect(parseServerDocFrame(awarenessFrame(expiresAt))).toBeNull()
    },
  )

  describe('doc_reset seq', () => {
    it.for([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN, '1'])(
      'rejects an invalid value: %s',
      (seq) => {
        expect(parseServerDocFrame(sequencedFrame('doc_reset', seq))).toBeNull()
      },
    )

    it('accepts zero', () => {
      expect(
        parseServerDocFrame(sequencedFrame('doc_reset', 0))?.data,
      ).toMatchObject({ seq: 0 })
    })
  })

  describe('doc_reset lineage_seq', () => {
    it.for([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN, '1'])(
      'rejects an invalid value: %s',
      (lineageSeq) => {
        expect(
          parseServerDocFrame({
            type: 'doc_reset',
            data: {
              v: 1,
              workflow_id: 'wf-1',
              seq: 43,
              lineage_seq: lineageSeq,
            },
          }),
        ).toBeNull()
      },
    )

    it('rejects a reset event with no lineage_seq at all, rather than falling back to seq', () => {
      expect(
        parseServerDocFrame({
          type: 'doc_reset',
          data: { v: 1, workflow_id: 'wf-1', seq: 43 },
        }),
      ).toBeNull()
    })

    it('accepts zero, distinct from seq', () => {
      expect(
        parseServerDocFrame({
          type: 'doc_reset',
          data: { v: 1, workflow_id: 'wf-1', seq: 43, lineage_seq: 0 },
        })?.data,
      ).toMatchObject({ seq: 43, lineageSeq: 0 })
    })
  })

  it.for([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN, '1'])(
    'omits an invalid doc_subscribed seq while preserving the ack: %s',
    (seq) => {
      expect(
        parseServerDocFrame(sequencedFrame('doc_subscribed', seq)),
      ).toEqual({
        type: 'doc_subscribed',
        data: { workflowId: 'wf-1', ok: true, lineageSeq: 0 },
      })
    },
  )

  it('accepts doc_subscribed without seq', () => {
    const frame = parseServerDocFrame(unsequencedSubscribedFrame())
    expect(frame).toEqual({
      type: 'doc_subscribed',
      data: { workflowId: 'wf-1', ok: true, lineageSeq: 0 },
    })
    expect(frame?.data).not.toHaveProperty('seq')
  })

  it.for([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN, '1'])(
    'omits an invalid doc_ops_result seq while preserving the result: %s',
    (seq) => {
      expect(parseServerDocFrame(docOpsResultFrame(seq))).toEqual({
        type: 'doc_ops_result',
        data: {
          workflowId: 'wf-1',
          ok: true,
          applied: [],
          skipped: [],
        },
      })
    },
  )

  it('accepts a valid doc_ops_result seq', () => {
    expect(parseServerDocFrame(docOpsResultFrame(0))?.data).toMatchObject({
      seq: 0,
    })
  })

  it('accepts doc_ops_result without seq', () => {
    expect(parseServerDocFrame(docOpsResultFrame())?.data).not.toHaveProperty(
      'seq',
    )
  })

  it('accepts finite non-negative integer sequence and expiry values', () => {
    expect(parseServerDocFrame(updateFrame(0))?.data).toMatchObject({
      seq: 0,
      lineageSeq: 1,
    })
    expect(parseServerDocFrame(awarenessFrame(0))?.data).toMatchObject({
      expiresAt: 0,
    })
  })
})
