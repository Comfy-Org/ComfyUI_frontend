import { describe, expect, it, vi } from 'vitest'

import type { GraphView } from '@/platform/cloud/signedOutPreview/sharedGraphView'
import { sharedGraphView } from '@/platform/cloud/signedOutPreview/sharedGraphView'

type Box = [x: number, y: number, width: number, height: number]

const AREA = { left: 24, top: 24, right: 976, bottom: 720 }

interface PlacedItem {
  type: string
  boundingRect: Box
}

function node(type: string, box: Box): PlacedItem {
  return { type, boundingRect: box }
}

function group(box: Box) {
  return { boundingRect: box }
}

function graphOf(nodes: PlacedItem[], groups: { boundingRect: Box }[] = []) {
  return { nodes, groups }
}

function canvasElement(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 800),
  )
  return canvas
}

function onScreen(view: GraphView, [x, y, width, height]: Box) {
  const { scale, offset } = view
  return {
    left: (x + offset[0]) * scale,
    top: (y + offset[1]) * scale,
    right: (x + width + offset[0]) * scale,
    bottom: (y + height + offset[1]) * scale,
  }
}

describe('sharedGraphView', () => {
  it('keeps the view the workflow was saved with when it shows every working node', () => {
    const saved: GraphView = { scale: 1, offset: [100, 100] }
    const graph = graphOf([node('LoadImage', [0, 0, 200, 100])])

    expect(sharedGraphView(graph, canvasElement(), saved)).toBe(saved)
  })

  const unusableSaved: { case: string; saved: GraphView | undefined }[] = [
    { case: 'zoomed out too far', saved: { scale: 0.3, offset: [100, 100] } },
    { case: 'cutting a node off', saved: { scale: 1, offset: [900, 100] } },
    { case: 'missing', saved: undefined },
  ]

  it.for(unusableSaved)(
    'centres a small graph at the largest zoom when the saved view is $case',
    ({ saved }) => {
      const box: Box = [0, 0, 200, 100]
      const view = sharedGraphView(
        graphOf([node('LoadImage', box)]),
        canvasElement(),
        saved,
      )
      if (!view) throw new Error('expected a view')
      const shown = onScreen(view, box)

      expect(view.scale).toBe(1.5)
      expect(shown.left - AREA.left).toBeCloseTo(AREA.right - shown.right)
      expect(shown.top - AREA.top).toBeCloseTo(AREA.bottom - shown.bottom)
    },
  )

  it('frames only the working nodes, not notes beside them', () => {
    const working = node('LoadImage', [0, 0, 400, 300])
    const withNote = sharedGraphView(
      graphOf([working, node('Note', [-2000, -2000, 300, 300])]),
      canvasElement(),
      undefined,
    )
    const without = sharedGraphView(
      graphOf([working]),
      canvasElement(),
      undefined,
    )

    expect(withNote).toEqual(without)
  })

  it('shows nothing to frame for a graph of notes only', () => {
    const graph = graphOf([node('MarkdownNote', [0, 0, 300, 300])])

    expect(sharedGraphView(graph, canvasElement(), undefined)).toBeUndefined()
  })

  it('drops nodes from the left when the graph is too wide to read', () => {
    const left: Box = [0, 0, 200, 100]
    const right: Box = [3000, 0, 200, 100]
    const view = sharedGraphView(
      graphOf([node('LoadImage', left), node('SaveImage', right)]),
      canvasElement(),
      undefined,
    )
    if (!view) throw new Error('expected a view')

    expect(onScreen(view, right).left).toBeGreaterThanOrEqual(AREA.left)
    expect(onScreen(view, right).right).toBeLessThanOrEqual(AREA.right)
    expect(onScreen(view, left).right).toBeLessThan(AREA.left)
  })

  it('fills the width from the top for a tall graph', () => {
    const box: Box = [0, 0, 400, 4000]
    const view = sharedGraphView(
      graphOf([node('LoadImage', box)]),
      canvasElement(),
      undefined,
    )
    if (!view) throw new Error('expected a view')

    expect(view.scale).toBe(0.55)
    expect(onScreen(view, box).top).toBeCloseTo(AREA.top)
  })

  it('keeps a group around the shown nodes whole', () => {
    const outline: Box = [0, 0, 1000, 600]
    const view = sharedGraphView(
      graphOf([node('LoadImage', [100, 100, 200, 100])], [group(outline)]),
      canvasElement(),
      undefined,
    )
    if (!view) throw new Error('expected a view')
    const shown = onScreen(view, outline)

    expect(shown.left).toBeCloseTo(AREA.left)
    expect(shown.right).toBeCloseTo(AREA.right)
    expect(shown.bottom).toBeLessThanOrEqual(AREA.bottom)
  })
})
