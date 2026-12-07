import { describe, expect, it } from 'vitest'

import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import {
  bindComparePair,
  compareFileViewQuery,
  isBeforeFresh
} from '@/workbench/extensions/agent/utils/comparePairBinding'
import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import { classifyAssetUrl } from '@/workbench/extensions/agent/utils/replyAssets'

function pair(overrides: Partial<ComparePair> = {}): ComparePair {
  return {
    v: 1,
    kind: 'upscale',
    before: { filename: 'photo.png', subfolder: '', type: 'input' },
    after: {
      node_id: '9',
      filename: 'up_00001_.png',
      subfolder: '',
      type: 'output'
    },
    align: 'exact',
    job_id: 'job-1',
    job_started_at: '2026-12-04T10:00:00Z',
    ...overrides
  }
}

function replyImage(query: string): ReplyAsset {
  const asset = classifyAssetUrl(`/api/view?${query}`)
  if (!asset) throw new Error(`not an asset: ${query}`)
  return asset
}

const upscaled = replyImage('filename=up_00001_.png&subfolder=&type=output')

describe('bindComparePair', () => {
  it('binds an image to the one pair whose output it is', () => {
    const declared = pair()
    expect(bindComparePair(upscaled, [declared])).toBe(declared)
  })

  it.for([
    ['a different filename', 'filename=up_00002_.png&subfolder=&type=output'],
    ['a different subfolder', 'filename=up_00001_.png&subfolder=x&type=output'],
    ['a different type', 'filename=up_00001_.png&subfolder=&type=temp'],
    ['no type in the url', 'filename=up_00001_.png&subfolder=']
  ])('binds nothing for %s', ([, query]) => {
    expect(bindComparePair(replyImage(query), [pair()])).toBeNull()
  })

  it.for([
    ['', true, true],
    ['', false, false],
    ['&workspace_id=active', false, true],
    ['&workspace_id=other', true, false],
    ['&workspace_id=active&workspace_id=other', true, false]
  ] as const)(
    'binds workspace parameters %s (unscoped allowed: %s) only when they match',
    ([scope, allowUnscoped, expected]) => {
      const asset = replyImage(`filename=up_00001_.png&type=output${scope}`)
      expect(!!bindComparePair(asset, [pair()], 'active', allowUnscoped)).toBe(
        expected
      )
    }
  )

  it('reads a missing subfolder as the root subfolder', () => {
    const asset = replyImage('filename=up_00001_.png&type=output')
    expect(bindComparePair(asset, [pair()])).not.toBeNull()
  })

  it('binds nothing when two different pairs claim the same output', () => {
    const other = pair({
      before: { filename: 'other.png', subfolder: '', type: 'input' }
    })
    expect(bindComparePair(upscaled, [pair(), other])).toBeNull()
  })

  it('counts the same pair from two waits on one output once', () => {
    const declared = pair()
    expect(
      bindComparePair(upscaled, [declared, { ...declared, job_id: 'job-1' }])
    ).toEqual(declared)
  })

  it('binds nothing when two jobs claim the same paths', () => {
    const rerun = pair({
      job_id: 'job-2',
      job_started_at: '2026-12-04T10:05:00Z'
    })
    expect(bindComparePair(upscaled, [pair(), rerun])).toBeNull()
  })

  it("binds nothing for another origin's /view url", () => {
    const foreign = classifyAssetUrl(
      'https://x.com/view?filename=up_00001_.png&subfolder=&type=output'
    )
    expect(foreign && bindComparePair(foreign, [pair()])).toBeNull()
  })

  it('binds nothing when the turn declared no pairs', () => {
    expect(bindComparePair(upscaled, [])).toBeNull()
  })

  it('binds nothing for a non-/view url or a non-image', () => {
    const external = classifyAssetUrl('https://x.com/media/up_00001_.png')
    const video = replyImage('filename=up_00001_.mp4&subfolder=&type=output')
    const videoPair = pair({
      after: { ...pair().after, filename: 'up_00001_.mp4' }
    })
    expect(external && bindComparePair(external, [pair()])).toBeNull()
    expect(bindComparePair(video, [videoPair])).toBeNull()
  })
})

describe('isBeforeFresh', () => {
  const jobStartedAt = '2026-12-04T10:00:00Z'

  it.for([
    ['older than the job', 'Fri, 04 Dec 2026 09:59:00 GMT', true],
    [
      'in the second the job started (ambiguous)',
      'Fri, 04 Dec 2026 10:00:00 GMT',
      false
    ],
    ['newer than the job', 'Fri, 04 Dec 2026 10:00:01 GMT', false],
    ['missing', null, false],
    ['unparseable', 'yesterday-ish', false]
  ] as const)('on Local, a Last-Modified %s → %s', ([, lastModified, ok]) => {
    expect(isBeforeFresh({ isCloud: false, lastModified, jobStartedAt })).toBe(
      ok
    )
  })

  it('treats a write in a fractional job start second as ambiguous', () => {
    expect(
      isBeforeFresh({
        isCloud: false,
        lastModified: 'Fri, 04 Dec 2026 10:00:00 GMT',
        jobStartedAt: '2026-12-04T10:00:00.500Z'
      })
    ).toBe(false)
  })

  it('fails closed on an unparseable job start', () => {
    expect(
      isBeforeFresh({
        isCloud: false,
        lastModified: 'Fri, 04 Dec 2026 09:00:00 GMT',
        jobStartedAt: 'soon'
      })
    ).toBe(false)
  })

  it('skips the check on Cloud', () => {
    expect(
      isBeforeFresh({ isCloud: true, lastModified: null, jobStartedAt })
    ).toBe(true)
  })
})

describe('compareFileViewQuery', () => {
  it('addresses the file by filename, subfolder and type', () => {
    expect(
      compareFileViewQuery({
        filename: 'a b.png',
        subfolder: 'edits',
        type: 'input'
      })
    ).toBe('/view?filename=a+b.png&subfolder=edits&type=input')
  })
})
