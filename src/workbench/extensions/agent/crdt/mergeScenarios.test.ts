import { assert, describe, expect, it } from 'vitest'
import { reactive } from 'vue'

import { getMergeScenarios, runScenario } from './mergeScenarios'

function scenario(id: string) {
  const found = getMergeScenarios().find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no scenario ${id}`)
  return found
}

function verdicts(id: string) {
  return runScenario(scenario(id)).entries.map((entry) => entry.verdict)
}

describe('merge scenarios the merge lab explains, against the pinned applier', () => {
  it('shows a write to a deleted node vanishing, and a re-add NOT restoring it', () => {
    const simulation = runScenario(scenario('delete-then-write-then-add'))

    expect(simulation.entries.map((entry) => entry.verdict)).toEqual([
      { kind: 'applied' },
      { kind: 'no-op', because: 'delete-wins' },
      { kind: 'applied' },
    ])
    expect(
      simulation.survivingWidgets['A.text'],
      'the widget edit made while the node was deleted is gone; the re-added node carries the add payload',
    ).toBe('a dog')
    expect(simulation.survivingNodeIds).toContain('A')
  })

  it('names the incumbent stamp when a stale write loses a register', () => {
    const [winner, loser] = runScenario(scenario('stale-write-loses')).entries

    expect(winner.verdict).toEqual({ kind: 'applied' })
    expect(loser.verdict.kind).toBe('lww-dropped')
    expect(
      loser.verdict.kind === 'lww-dropped' && loser.verdict.incumbent?.[2],
    ).toBe(winner.opId)
    expect(loser.explanation).toContain('Last-writer-wins')
  })

  it('reads an incumbent stamp at the losing op position inside one batch', () => {
    const source = scenario('stale-write-loses')
    const winnerOp = source.batches.flat().at(0)
    const loserOp = source.batches.flat().at(1)
    assert.exists(winnerOp, 'scenario needs two writes')
    assert.exists(loserOp, 'scenario needs two writes')
    const laterOp = {
      ...winnerOp,
      op_id: crypto.randomUUID().replaceAll('-', ''),
      base_version: winnerOp.base_version + 1,
    }
    const [winner, loser, later] = runScenario({
      ...source,
      batches: [[winnerOp, loserOp, laterOp]],
    }).entries

    expect(loser.verdict).toEqual({
      kind: 'lww-dropped',
      incumbent: winner.stamp,
    })
    expect(loser.verdict).not.toEqual({
      kind: 'lww-dropped',
      incumbent: later.stamp,
    })
  })

  it('distinguishes an idempotent resend from a conflict', () => {
    expect(verdicts('idempotent-resend')).toEqual([
      { kind: 'applied' },
      { kind: 'no-op', because: 'duplicate-op-id' },
    ])
  })

  it('reports the ops behind a rejection as never attempted, not as failures', () => {
    const [first, failed, tail] = runScenario(scenario('batch-abort')).entries

    expect(first.verdict).toEqual({ kind: 'applied' })
    expect(failed.verdict.kind).toBe('rejected')
    expect(tail.verdict).toEqual({ kind: 'not-reached', code: 'batch_aborted' })
    expect(tail.explanation).toContain('Never attempted')
  })

  it('keeps the applied prefix when a batch aborts', () => {
    const { survivingWidgets } = runScenario(scenario('batch-abort'))

    expect(survivingWidgets['B.seed']).toBe(99)
    expect(survivingWidgets['B.steps']).toBe(20)
  })

  it('breaks a same-base_version tie on the actor, not on arrival order', () => {
    const simulation = runScenario(scenario('concurrent-widget-writes'))
    const [first, second] = simulation.entries

    expect(first.register).toBe(second.register)
    expect(first.registerLabel).toContain('widget "seed"')
    expect(first.verdict).toEqual({ kind: 'applied' })
    expect(second.verdict.kind).toBe('lww-dropped')
    expect(simulation.survivingWidgets['B.seed']).toBe(222)
  })

  it('runs a scenario held in Vue reactive state', () => {
    const proxied = reactive({
      ...scenario('delete-then-write-then-add'),
    })

    expect(
      () => runScenario(proxied),
      'a deep reactive proxy reaching structuredClone in mint() throws DataCloneError',
    ).not.toThrow()
    expect(runScenario(proxied).entries).toHaveLength(3)
  })

  it('gives every op a register, a stamp and a human explanation', () => {
    for (const candidate of getMergeScenarios()) {
      for (const entry of runScenario(candidate).entries) {
        expect(entry.register).not.toBe('')
        expect(entry.stamp).toHaveLength(3)
        expect(entry.explanation.length).toBeGreaterThan(10)
      }
    }
  })
})
