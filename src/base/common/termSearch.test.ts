import { describe, expect, it } from 'vitest'

import { createTermSearch } from './termSearch'

const nodes = ['Load VAE', 'Load CLIP Vision', 'CLIP Loader', 'VAE Decode']

describe('createTermSearch', () => {
  it.for([
    { query: 'clip load', expected: ['Load CLIP Vision', 'CLIP Loader'] },
    { query: 'VAE  dec', expected: ['VAE Decode'] },
    { query: 'clip vae', expected: [] },
    { query: '  ', expected: nodes }
  ])('matches "$query" against every term', ({ query, expected }) => {
    const search = createTermSearch(nodes, (node) => node)

    expect(search(query)).toEqual(expected)
  })
})
