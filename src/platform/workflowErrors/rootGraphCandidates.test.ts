import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, watch } from 'vue'

import { releaseRootGraph } from '@/core/graph/rootGraphRelease'
import { useRootGraphCandidates } from '@/platform/workflowErrors/rootGraphCandidates'

const ROOT = toRootGraphId('11111111-1111-4111-8111-111111111111')
const OTHER_ROOT = toRootGraphId('22222222-2222-4222-8222-222222222222')

interface Candidate {
  nodeId?: string
  widgetName: string
  name: string
}

function candidate(
  nodeId: string | undefined,
  name = `${nodeId}.bin`,
  widgetName = 'file',
): Candidate {
  return { nodeId, widgetName, name }
}

function createCandidates(onRemoved?: (removed: Candidate[]) => void) {
  const scope = effectScope()
  const candidates = scope.run(() =>
    useRootGraphCandidates<Candidate>({ onRemoved }),
  )
  if (!candidates) throw new Error('Expected root graph candidates')
  onTestFinished(() => scope.stop())
  return candidates
}

function nodeIdsOf(candidates: Candidate[] | null) {
  return candidates?.map((c) => c.nodeId) ?? null
}

describe(useRootGraphCandidates, () => {
  it.for([
    {
      remover: 'removeCandidatesByNodeId',
      scenario: 'some',
      remove: (c: ReturnType<typeof createCandidates>) =>
        c.removeCandidatesByNodeId(ROOT, '1'),
      seeded: ['1', '2', '1:3'],
      remaining: ['2', '1:3'],
    },
    {
      remover: 'removeCandidatesByNodeId',
      scenario: 'every',
      remove: (c: ReturnType<typeof createCandidates>) =>
        c.removeCandidatesByNodeId(ROOT, '1'),
      seeded: ['1'],
      remaining: null,
    },
    {
      remover: 'removeCandidatesByWidget',
      scenario: 'some',
      remove: (c: ReturnType<typeof createCandidates>) =>
        c.removeCandidatesByWidget(ROOT, '1', 'file'),
      seeded: ['1', '2'],
      remaining: ['2'],
    },
    {
      remover: 'removeCandidatesInContainer',
      scenario: 'direct and nested children of',
      remove: (c: ReturnType<typeof createCandidates>) =>
        c.removeCandidatesInContainer(ROOT, '65:70'),
      seeded: ['65:70:63', '65:70:80:5', '65:705:1', '65:70', '65:80:5'],
      remaining: ['65:705:1', '65:70', '65:80:5'],
    },
    {
      remover: 'removeCandidatesInContainer',
      scenario: 'every candidate in',
      remove: (c: ReturnType<typeof createCandidates>) =>
        c.removeCandidatesInContainer(ROOT, '65:70'),
      seeded: ['65:70:63', '65:70:64'],
      remaining: null,
    },
  ])(
    '$remover removes $scenario the matching candidates',
    ({ remove, seeded, remaining }) => {
      const candidates = createCandidates()
      candidates.setCandidates(
        ROOT,
        seeded.map((id) => candidate(id)),
      )

      remove(candidates)

      expect(nodeIdsOf(candidates.candidatesFor(ROOT))).toEqual(remaining)
    },
  )

  it('removeCandidatesInContainer keeps candidates without a node id', () => {
    const candidates = createCandidates()
    candidates.setCandidates(ROOT, [
      candidate(undefined, 'workflow.bin'),
      candidate('65:70:1'),
    ])

    candidates.removeCandidatesInContainer(ROOT, '65:70')

    expect(nodeIdsOf(candidates.candidatesFor(ROOT))).toEqual([undefined])
  })

  it('does not notify readers or report removals when nothing matches', () => {
    const onRemoved = vi.fn()
    const candidates = createCandidates(onRemoved)
    candidates.setCandidates(ROOT, [candidate('5')])
    const onChange = vi.fn()
    const stop = watch(() => candidates.candidatesFor(ROOT), onChange, {
      flush: 'sync',
    })

    candidates.removeCandidatesByNodeId(ROOT, '99')
    candidates.removeCandidatesByWidget(ROOT, '5', 'other')
    candidates.removeCandidatesInContainer(ROOT, '99')
    candidates.removeCandidatesByNodeId(OTHER_ROOT, '5')
    stop()

    expect(onChange).not.toHaveBeenCalled()
    expect(onRemoved).not.toHaveBeenCalled()
  })

  it('reports the removed candidates', () => {
    const removed: Candidate[][] = []
    const candidates = createCandidates((r) => removed.push(r))
    candidates.setCandidates(ROOT, [candidate('1'), candidate('2')])

    candidates.removeCandidatesByNodeId(ROOT, '1')

    expect(removed).toEqual([[candidate('1')]])
  })

  it.for([
    { scenario: 'appends new candidates', existing: ['1'], added: ['2'] },
    { scenario: 'starts an empty root', existing: [], added: ['2'] },
    { scenario: 'skips duplicates', existing: ['1'], added: ['1'] },
    { scenario: 'ignores an empty list', existing: [], added: [] },
  ])('addCandidates $scenario', ({ existing, added }) => {
    const candidates = createCandidates()
    candidates.setCandidates(
      ROOT,
      existing.map((id) => candidate(id)),
    )

    candidates.addCandidates(
      ROOT,
      added.map((id) => candidate(id)),
    )

    const expected = [...new Set([...existing, ...added])]
    expect(nodeIdsOf(candidates.candidatesFor(ROOT))).toEqual(
      expected.length ? expected : null,
    )
  })

  it('finds the candidates on a widget and tracks later writes', () => {
    const candidates = createCandidates()
    candidates.setCandidates(ROOT, [
      candidate('1', 'a.bin'),
      candidate('1', 'b.bin', 'other'),
    ])

    expect(candidates.candidatesOnWidget(ROOT, '1', 'file')).toEqual([
      candidate('1', 'a.bin'),
    ])

    candidates.removeCandidatesByWidget(ROOT, '1', 'file')

    expect(candidates.candidatesOnWidget(ROOT, '1', 'file')).toEqual([])
    expect(candidates.candidatesOnWidget(OTHER_ROOT, '1', 'other')).toEqual([])
  })

  it('aborts the previous verification of the same root graph only', () => {
    const candidates = createCandidates()
    const first = candidates.restartVerification(ROOT)
    const other = candidates.restartVerification(OTHER_ROOT)

    candidates.restartVerification(ROOT)

    expect(first.signal.aborted).toBe(true)
    expect(other.signal.aborted).toBe(false)
  })

  it.for([
    {
      ending: 'cleared',
      end: (c: ReturnType<typeof createCandidates>) => c.clear(ROOT),
    },
    { ending: 'released', end: () => releaseRootGraph(ROOT) },
  ])(
    'drops only the $ending root graph candidates and verification',
    ({ end }) => {
      const candidates = createCandidates()
      candidates.setCandidates(ROOT, [candidate('1')])
      candidates.setCandidates(OTHER_ROOT, [candidate('2')])
      const ended = candidates.restartVerification(ROOT)
      const kept = candidates.restartVerification(OTHER_ROOT)

      end(candidates)

      expect(candidates.candidatesFor(ROOT)).toBeNull()
      expect(ended.signal.aborted).toBe(true)
      expect(candidates.isVerifying(ROOT)).toBe(false)
      expect(nodeIdsOf(candidates.candidatesFor(OTHER_ROOT))).toEqual(['2'])
      expect(kept.signal.aborted).toBe(false)
      expect(candidates.isVerifying(OTHER_ROOT)).toBe(true)
    },
  )

  it('keeps a superseded verification from ending the current one', () => {
    const candidates = createCandidates()
    const superseded = candidates.restartVerification(ROOT)
    const current = candidates.restartVerification(ROOT)

    candidates.endVerification(ROOT, superseded)

    expect(candidates.isVerifying(ROOT)).toBe(true)

    candidates.endVerification(ROOT, current)

    expect(candidates.isVerifying(ROOT)).toBe(false)
    expect(current.signal.aborted).toBe(false)
  })
})
