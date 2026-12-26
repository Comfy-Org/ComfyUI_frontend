import { describe, expect, it } from 'vitest'

import {
  isValidSearchAttributionId,
  normalizeSearchAttribution,
  parseTemplateUrlOpenSource,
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
    { value: 123, expected: false },
  ])('validates $value as $expected', ({ value, expected }) => {
    expect(isValidSearchAttributionId(value)).toBe(expected)
  })

  it.for([
    {
      name: 'valid searchId and searchSessionId',
      input: { searchId: 'search-123', searchSessionId: 'session-456' },
      expected: { searchId: 'search-123', searchSessionId: 'session-456' },
    },
    {
      name: 'valid searchId with invalid searchSessionId',
      input: { searchId: 'search-123', searchSessionId: 'bad session' },
      expected: { searchId: 'search-123' },
    },
    {
      name: 'invalid searchId with valid searchSessionId',
      input: { searchId: 'bad id', searchSessionId: 'session-456' },
      expected: {},
    },
    {
      name: 'orphan searchSessionId without searchId',
      input: { searchSessionId: 'session-456' },
      expected: {},
    },
    {
      name: 'undefined input',
      input: undefined,
      expected: {},
    },
  ])('normalizes $name', ({ input, expected }) => {
    expect(normalizeSearchAttribution(input)).toEqual(expected)
  })

  it.for([
    {
      name: 'explicit launcher_search without search attribution',
      input: { rawOpenSource: 'launcher_search', hasSearchAttribution: false },
      expected: 'launcher_search',
    },
    {
      name: 'explicit template with search attribution',
      input: { rawOpenSource: 'template', hasSearchAttribution: true },
      expected: 'template',
    },
    {
      name: 'missing open_source with search attribution',
      input: { rawOpenSource: undefined, hasSearchAttribution: true },
      expected: 'launcher_search',
    },
    {
      name: 'missing open_source without search attribution',
      input: { rawOpenSource: undefined, hasSearchAttribution: false },
      expected: undefined,
    },
    {
      name: 'invalid open_source with search attribution',
      input: { rawOpenSource: 'invalid_source', hasSearchAttribution: true },
      expected: undefined,
    },
  ])('resolves template URL open_source for $name', ({ input, expected }) => {
    expect(parseTemplateUrlOpenSource(input)).toBe(expected)
  })
})
