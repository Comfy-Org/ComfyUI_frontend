import { afterEach, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

function createMountedCanvas() {
  const container = document.createElement('div')
  document.body.append(container)
  const element = document.createElement('canvas')
  container.append(element)
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  const canvas = new LGraphCanvas(element, new LGraph(), { skip_render: true })
  return { canvas, container }
}

function openEditor(e: MouseEvent | null) {
  const group = { title: 'Group' }
  LGraphCanvas.onShowPropertyEditor(
    {},
    // Legacy extensions (rgthree "Add Group") pass nulls for the menu args.
    null as never,
    e,
    null as never,
    group
  )
  const dialog = document.querySelector<HTMLDivElement>('.graphdialog')
  if (!dialog) throw new Error('property editor dialog not shown')
  return dialog
}

describe('LGraphCanvas.onShowPropertyEditor', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('positions the dialog at the event pointer', () => {
    createMountedCanvas()

    const dialog = openEditor(
      new MouseEvent('click', { clientX: 120, clientY: 80 })
    )

    expect(dialog.style.left).toBe('100px')
    expect(dialog.style.top).toBe('60px')
  })

  it('falls back to the last canvas pointer when an extension passes no event', () => {
    const { canvas } = createMountedCanvas()
    canvas.mouse[0] = 300
    canvas.mouse[1] = 200

    const dialog = openEditor(null)

    expect(dialog.style.left).toBe('280px')
    expect(dialog.style.top).toBe('180px')
  })
})
