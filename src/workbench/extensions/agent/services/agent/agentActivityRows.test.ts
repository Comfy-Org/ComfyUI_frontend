import { describe, expect, it } from 'vitest'

import { foldActivity } from './agentActivityRows'
import type { ToolPart } from './agentMessageParts'

function tool(name: string, ok?: boolean, durationMs?: number): ToolPart {
  return {
    type: 'tool',
    callId: `${name}-${durationMs}`,
    name,
    state: 'done',
    ok,
    durationMs,
  }
}

describe('foldActivity', () => {
  it('keeps each partial script separate from adjacent failures', () => {
    expect(
      foldActivity([
        tool('run_script', false, 1),
        { ...tool('run_script', false, 2), partialEdits: true },
        { ...tool('run_script', false, 3), partialEdits: true },
        tool('run_script', false, 4),
      ]),
    ).toMatchObject([
      { count: 1 },
      { count: 1, partialEdits: true },
      { count: 1, partialEdits: true },
      { count: 1 },
    ])
  })

  it('BE-24672: carries the truncated mark onto the thinking row', () => {
    const rows = foldActivity([
      { type: 'thinking', text: 'Whole.', state: 'done' },
      { type: 'thinking', text: 'Cut…', state: 'done', truncated: true },
    ])

    expect(rows).toEqual([
      { kind: 'thinking', text: 'Whole.', state: 'done' },
      { kind: 'thinking', text: 'Cut…', state: 'done', truncated: true },
    ])
  })

  it('folds a consecutive re-run into one counted row', () => {
    const rows = foldActivity([
      tool('add_node', true, 1300),
      tool('add_node', true, 200),
    ])

    expect(rows).toEqual([
      {
        kind: 'tool',
        name: 'add_node',
        state: 'done',
        ok: true,
        count: 2,
      },
    ])
  })

  it('keeps a re-run separate once another step interrupts it', () => {
    const rows = foldActivity([
      tool('add_node', true, 100),
      tool('set_widget', true, 100),
      tool('add_node', true, 100),
    ])

    expect(rows.map((row) => row.kind === 'tool' && row.name)).toEqual([
      'add_node',
      'set_widget',
      'add_node',
    ])
  })

  it('keeps different loaded skills as distinct steps', () => {
    const rows = foldActivity([
      { ...tool('load_skill'), skill: 'building' },
      { ...tool('load_skill'), skill: 'comfy-director' },
    ])

    expect(rows).toEqual([
      expect.objectContaining({ skill: 'building', count: 1 }),
      expect.objectContaining({ skill: 'comfy-director', count: 1 }),
    ])
  })

  it('ignores skill metadata for tools that do not display it', () => {
    const rows = foldActivity([
      { ...tool('search_nodes'), skill: 'building' },
      { ...tool('search_nodes'), skill: 'comfy-director' },
    ])

    expect(rows).toEqual([
      expect.objectContaining({ name: 'search_nodes', count: 2 }),
    ])
  })

  it('keeps each downloaded file as its own step', () => {
    const rows = foldActivity([
      tool('bash'),
      { ...tool('bash'), download: 'flux1-dev.safetensors' },
      { ...tool('bash'), download: 'ae.safetensors' },
      { ...tool('bash'), download: 'ae.safetensors' },
    ])

    expect(rows).toEqual([
      expect.objectContaining({ name: 'bash', download: undefined, count: 1 }),
      expect.objectContaining({ download: 'flux1-dev.safetensors', count: 1 }),
      expect.objectContaining({ download: 'ae.safetensors', count: 2 }),
    ])
  })

  it('keeps each named command as its own step', () => {
    const rows = foldActivity([
      { ...tool('bash'), command: 'pip install' },
      { ...tool('bash'), command: 'python train.py' },
      { ...tool('bash'), command: 'python train.py' },
    ])

    expect(rows).toEqual([
      expect.objectContaining({ command: 'pip install', count: 1 }),
      expect.objectContaining({ command: 'python train.py', count: 2 }),
    ])
  })

  it('shows the latest download progress on a folded step', () => {
    const rows = foldActivity([
      { ...tool('bash'), download: 'ae.safetensors', downloadBytes: 10 },
      {
        ...tool('bash'),
        download: 'ae.safetensors',
        state: 'streaming',
        downloadBytes: 50,
        downloadTotalBytes: 100,
      },
    ])

    expect(rows).toEqual([
      expect.objectContaining({
        download: 'ae.safetensors',
        downloadBytes: 50,
        downloadTotalBytes: 100,
        count: 2,
      }),
    ])
  })

  it('uses the latest settled outcome and retains the in-flight state', () => {
    const rows = foldActivity([
      tool('add_node', true, 100),
      { type: 'tool', callId: 'c2', name: 'add_node', state: 'streaming' },
      tool('add_node', false, 101),
    ])

    expect(rows[0]).toMatchObject({ count: 3, ok: false, state: 'streaming' })
  })

  it('retains the settled outcome when the latest retry is still streaming', () => {
    const rows = foldActivity([
      tool('add_node', true, 100),
      tool('add_node', false, 101),
      { type: 'tool', callId: 'c2', name: 'add_node', state: 'streaming' },
    ])

    expect(rows[0]).toMatchObject({ count: 3, ok: false, state: 'streaming' })
  })

  it('clears a prior outcome when the latest settled retry is unresolved', () => {
    const rows = foldActivity([
      tool('remember', true, 100),
      tool('remember', undefined, 101),
    ])

    expect(rows[0]).toMatchObject({ count: 2, state: 'done' })
    expect(rows[0]).toHaveProperty('ok', undefined)
  })

  it('shows a successful retry as successful', () => {
    const rows = foldActivity([
      { ...tool('load_skill', false), skill: 'comfy-director' },
      { ...tool('load_skill', true), skill: 'comfy-director' },
    ])

    expect(rows[0]).toMatchObject({ count: 2, ok: true })
  })

  it.for([
    { order: 'unconfirmed first', verdicts: [false, true] },
    { order: 'unconfirmed last', verdicts: [true, false] },
  ])(
    'keeps a folded row unconfirmed when any write was unconfirmed ($order)',
    ({ verdicts }) => {
      const rows = foldActivity(
        verdicts.map((canvasConfirmed) => ({
          ...tool('add_node', true),
          canvasConfirmed,
        })),
      )

      expect(rows[0]).toMatchObject({ count: 2, canvasConfirmed: false })
    },
  )

  it.for([
    { order: 'both confirmed', verdicts: [true, true] },
    { order: 'confirmed then pending', verdicts: [true, undefined] },
    { order: 'pending then confirmed', verdicts: [undefined, true] },
  ])(
    'records a folded row as confirmed when no verdict is unconfirmed ($order)',
    ({ verdicts }) => {
      const rows = foldActivity(
        verdicts.map((canvasConfirmed) => ({
          ...tool('add_node', true),
          canvasConfirmed,
        })),
      )

      expect(rows[0]).toMatchObject({ count: 2, canvasConfirmed: true })
    },
  )
})
