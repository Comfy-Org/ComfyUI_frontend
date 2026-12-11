import { describe, expect, it } from 'vitest'

import {
  isValidSearchAttributionId,
  normalizeSearchAttribution,
  parseTemplateUrlOpenSource
} from './searchAttribution'

describe('searchAttribution', () => {
  it.for([
    { value: '550e8400-e29b-41d4-a716-446655440000', expected: true },
    { value: 'sess_01.abc:xyz-9', expected: true },
    { value: 'a'.repeat(128), expected: true },
    { value: '', expected: false },
    { value: 'a'.repeat(129), expected: false },
    { value: '-leading-dash', expected: false },
    { value: '../path/traversal', expected: false },
    { value: 'has space', expected: false },
    { value: undefined, expected: false },
    { value: 123, expected: false }
  ])('validates $value as $expected', ({ value, expected }) => {
    expect(isValidSearchAttributionId(value)).toBe(expected)
  })

  it('normalizes valid searchId and searchSessionId and strips invalid values', () => {
    expect(
      normalizeSearchAttribution({
        searchId: 'search-123',
        searchSessionId: 'session-456'
      })
    ).toEqual({
      searchId: 'search-123',
      searchSessionId: 'session-456'
    })

    expect(
      normalizeSearchAttribution({
        searchId: 'bad id',
        searchSessionId: 'session-456'
      })
    ).toEqual({
      searchSessionId: 'session-456'
    })

    expect(normalizeSearchAttribution()).toEqual({})
  })

  it('resolves template URL open_source cleanly', () => {
    expect(
      parseTemplateUrlOpenSource({
        rawOpenSource: 'launcher_search',
        hasSearchAttribution: false
      })
    ).toBe('launcher_search')
    expect(
      parseTemplateUrlOpenSource({
        rawOpenSource: 'template',
        hasSearchAttribution: true
      })
    ).toBe('template')
    expect(
      parseTemplateUrlOpenSource({
        rawOpenSource: undefined,
        hasSearchAttribution: true
      })
    ).toBe('launcher_search')
    expect(
      parseTemplateUrlOpenSource({
        rawOpenSource: undefined,
        hasSearchAttribution: false
      })
    ).toBeUndefined()
    expect(
      parseTemplateUrlOpenSource({
        rawOpenSource: 'invalid_source',
        hasSearchAttribution: true
      })
    ).toBeUndefined()
  })
})
