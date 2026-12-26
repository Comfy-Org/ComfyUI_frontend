import { describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'

import { useImageCandidates } from './useImageCandidates'

const outcomes = ['absent', 'fail', 'load'] as const
const combinations = (count: number): (typeof outcomes)[number][][] =>
  count === 0
    ? [[]]
    : combinations(count - 1).flatMap((prefix) =>
        outcomes.map((outcome) => [...prefix, outcome]),
      )

function modelCases(count: number) {
  return combinations(count).map((outcome) => {
    const urls = outcome.map((status, i) =>
      status === 'absent' ? undefined : `/candidate-${i}.png`,
    )
    const attempted = urls.filter((url): url is string => url !== undefined)
    const firstLoad = outcome.indexOf('load')
    const expected =
      firstLoad === -1
        ? [...attempted, undefined]
        : urls.slice(0, firstLoad + 1).filter(Boolean)
    const failures = outcome
      .slice(0, firstLoad === -1 ? undefined : firstLoad)
      .filter((status) => status === 'fail').length
    return { outcome: outcome.join('/'), urls, expected, failures }
  })
}

describe('bounded JXL image candidate model', () => {
  it.for([...modelCases(3), ...modelCases(2)])(
    '$outcome',
    ({ urls, expected, failures }) => {
      const scope = effectScope()
      const loader = scope.run(() =>
        useImageCandidates({ identity: 'asset', urls }),
      )
      expect(loader).toBeDefined()
      const trace = Array.from({ length: failures }).reduce<
        (string | undefined)[]
      >(
        (observed) => {
          loader?.fail(loader.attempt.value?.key ?? '')
          return [...observed, loader?.attempt.value?.src]
        },
        [loader?.attempt.value?.src],
      )
      expect(trace).toEqual(expected)
      scope.stop()
    },
  )

  it('deduplicates URL aliases and rejects stale errors after replacement', () => {
    const scope = effectScope()
    const first = '/candidate.png'
    const input = ref({
      identity: 'one',
      urls: [first, new URL(first, location.href).href, '/next.png'],
    })
    const loader = scope.run(() => useImageCandidates(input))
    const stale = loader?.attempt.value?.key ?? ''
    loader?.fail(stale)
    expect(loader?.attempt.value?.src).toBe('/next.png')
    input.value = { identity: 'one', urls: [first, '/replacement.png'] }
    expect(loader?.attempt.value?.src).toBe('/replacement.png')
    loader?.fail(stale)
    expect(loader?.attempt.value?.src).toBe('/replacement.png')
    input.value = { identity: 'two', urls: [first, '/replacement.png'] }
    expect(loader?.attempt.value?.src).toBe(first)
    loader?.fail(stale)
    expect(loader?.attempt.value?.src).toBe(first)
    scope.stop()
  })
})
