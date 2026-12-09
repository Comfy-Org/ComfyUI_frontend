// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import {
  BUILD_REVISION_META,
  buildRevisionPlugin,
  checkoutRevision
} from './buildRevision'

const SHA = '0123456789abcdef0123456789abcdef01234567'

const transform = async (revision: string | null) =>
  buildRevisionPlugin(revision).transformIndexHtml()

describe('checkoutRevision', () => {
  it('returns the full commit that git rev-parse HEAD reports', () => {
    const run = vi.fn(() => `${SHA}\n`)

    expect(checkoutRevision(run)).toBe(SHA)
    expect(run).toHaveBeenCalledWith('git', ['rev-parse', 'HEAD'])
  })

  it('ignores FRONTEND_COMMIT_HASH: provenance is the checkout, never an override', () => {
    vi.stubEnv('FRONTEND_COMMIT_HASH', 'f'.repeat(40))

    expect(checkoutRevision(() => SHA)).toBe(SHA)
  })

  it('omits the revision when Git fails despite a frontend override', () => {
    vi.stubEnv('FRONTEND_COMMIT_HASH', 'f'.repeat(40))

    expect(
      checkoutRevision(() => {
        throw new Error('not a git repository')
      })
    ).toBeNull()
  })

  const unusable: [string, () => string][] = [
    [
      'a failing git',
      () => {
        throw new Error('not a git repository')
      }
    ],
    ['a short SHA', () => SHA.slice(0, 7)],
    ['an uppercase SHA', () => SHA.toUpperCase()],
    ['a non-SHA answer', () => 'unknown']
  ]
  it.for(unusable)('returns null for %s', ([, run]) => {
    expect(checkoutRevision(run)).toBeNull()
  })
})

describe('buildRevisionPlugin', () => {
  it('adds one meta marker with the full revision to the document head', async () => {
    expect(await transform(SHA)).toEqual([
      {
        tag: 'meta',
        attrs: { name: BUILD_REVISION_META, content: SHA },
        injectTo: 'head'
      }
    ])
    expect(BUILD_REVISION_META).toBe('comfy-build-sha')
  })

  it('adds no marker without a revision, so the build reads as unknown', async () => {
    expect(await transform(null)).toEqual([])
  })
})
