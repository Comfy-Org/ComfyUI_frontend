import { describe, expect, it } from 'vitest'

import { canonicalLinkIdPattern, parseLinkId } from './linkId'

describe('canonicalLinkIdPattern', () => {
  const max = Number.MAX_SAFE_INTEGER
  const boundaryValues = [0, 1, 9, 10, 99, max, max - 1, max - 10, 10 ** 15]
  const samples = new Set([
    ...boundaryValues.flatMap((n) => [String(n), String(-n), String(n + 1)]),
    String(max + 1),
    '9007199254740999',
    '9007199254741000',
    '10000000000000000',
    '',
    '-',
    '-0',
    '00',
    '01',
    '1e0',
    '1.5',
    ' 1',
    'NaN',
    'Infinity',
  ])

  it.for([...samples])('accepts %j exactly when parseLinkId does', (value) => {
    expect(canonicalLinkIdPattern.test(value)).toBe(
      parseLinkId(value) !== undefined,
    )
  })
})
