import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import {
  LinkDirection,
  LinkMarkerShape,
  LinkRenderType
} from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { PointTuple } from '@comfyorg/shared-frontend-utils/geometry'

import { LLink } from '@/lib/litegraph/src/litegraph'
import { LitegraphLinkAdapter } from '@/renderer/core/canvas/litegraph/litegraphLinkAdapter'
import type { LinkRenderContext } from '@/renderer/core/canvas/litegraph/litegraphLinkAdapter'

const FRAME_MS = 1000 / 60

const droopy: LinkRenderContext = {
  renderMode: LinkRenderType.DROOPY_LINK,
  connectionWidth: 3,
  renderBorder: false,
  lowQuality: false,
  highQualityRender: true,
  scale: 1,
  linkMarkerShape: LinkMarkerShape.None,
  renderConnectionArrows: false,
  highlightedLinks: new Set(),
  defaultLinkColor: '#999',
  linkTypeColors: {}
}

describe('LitegraphLinkAdapter', () => {
  it('lets a revealed hidden link with a reroute come to rest in Droopy mode', () => {
    const adapter = new LitegraphLinkAdapter(false)
    const ctx = fromPartial<CanvasRenderingContext2D>({
      save: vi.fn(),
      restore: vi.fn(),
      stroke: vi.fn()
    })
    const link = new LLink(toLinkId(1), 'LATENT', 1, 0, 2, 0)
    const badge: PointTuple = [0, 0]
    const reroute: PointTuple = [300, 40]
    const input: PointTuple = [700, 0]
    const drawSegment = (
      from: PointTuple,
      to: PointTuple,
      startsAtBadge: boolean
    ) =>
      adapter.renderLinkDirect(
        ctx,
        from,
        to,
        link,
        false,
        0,
        null,
        LinkDirection.CENTER,
        LinkDirection.CENTER,
        droopy,
        { startsAtBadge }
      )

    for (let frame = 0; frame < 600; frame++) {
      drawSegment(badge, reroute, true)
      drawSegment(reroute, input, false)
      vi.advanceTimersByTime(FRAME_MS)
    }

    expect(adapter.hasSwingingRopes()).toBe(false)
  })

  it('widens the allowance for a rope that a rising node lifted out of its reach', () => {
    const adapter = new LitegraphLinkAdapter(false)
    const ctx = fromPartial<CanvasRenderingContext2D>({
      save: vi.fn(),
      restore: vi.fn(),
      stroke: vi.fn()
    })
    const link = new LLink(toLinkId(1), 'LATENT', 1, 0, 2, 0)
    const ends: [PointTuple, PointTuple] = [
      [0, 0],
      [200, 0]
    ]
    const drawOverNodeWithTopAt = (y: number) => {
      adapter.renderLinkDirect(
        ctx,
        ends[0],
        ends[1],
        link,
        false,
        0,
        null,
        LinkDirection.CENTER,
        LinkDirection.CENTER,
        { ...droopy, ropeObstacles: [{ x: 60, y, width: 80, height: 100 }] }
      )
      adapter.hasSwingingRopes()
      vi.advanceTimersByTime(FRAME_MS)
    }
    const unlifted = adapter.overhangOf(LinkRenderType.DROOPY_LINK, ends)

    Array.from({ length: 300 }, () => 80).forEach(drawOverNodeWithTopAt)
    Array.from({ length: 91 }, (_, step) => 80 - step * 2).forEach(
      drawOverNodeWithTopAt
    )

    expect(
      adapter.overhangOf(LinkRenderType.DROOPY_LINK, ends)
    ).toBeGreaterThan(unlifted + 40)
  })

  it.for([
    { name: 'a Droopy link', mode: LinkRenderType.DROOPY_LINK, reaches: true },
    { name: 'a Spline link', mode: LinkRenderType.SPLINE_LINK, reaches: false }
  ])(
    'reports whether $name can hang outside the box around its points',
    ({ mode, reaches }) => {
      const overhang = new LitegraphLinkAdapter(false).overhangOf(mode, [
        [0, 0],
        [1000, 0]
      ])

      expect(overhang > 0).toBe(reaches)
    }
  )
})
