import { describe, expect, it } from 'vitest'

import {
  normalizeDisabledExtensionPaths,
  validateDisabledExtensionPaths,
} from './extensionPath'

describe('disabled extension path representations', () => {
  const contentPath = '/extensions/a@v1-0123456789abcdef0123456789abcdef/'
  const releasePath =
    '/extensions/a@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/'

  it('preserves exact aliases for persistence', () => {
    expect(
      validateDisabledExtensionPaths([
        '/extensions/a/',
        contentPath,
        releasePath,
        contentPath,
      ]),
    ).toEqual(['/extensions/a/', contentPath, releasePath])
  })

  it('collapses exact aliases only when comparing runtime state', () => {
    expect(
      normalizeDisabledExtensionPaths([
        '/extensions/a/',
        contentPath,
        releasePath,
      ]),
    ).toEqual(['/extensions/a/'])
  })
})
