import { describe, expect, it, vi } from 'vitest'

import { useSelectionOperations } from '@/renderer/extensions/graphContextMenu/useSelectionOperations'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { app } from '@/scripts/app'

vi.mock(import('@/scripts/app'))

vi.mock(import('@/services/dialogService'))

function stubCanvas(selectOnly: boolean) {
  app.canvas.selectOnly = selectOnly
  app.canvas.selectedItems = new Set([new LGraphNode('Selected')])
}

describe('useSelectionOperations delete guard', () => {
  it('does not delete while the canvas is picking-only', () => {
    stubCanvas(true)

    useSelectionOperations().deleteSelection()

    expect(app.canvas.deleteSelected).not.toHaveBeenCalled()
  })

  it('deletes normally when the canvas is editable', () => {
    stubCanvas(false)

    useSelectionOperations().deleteSelection()

    expect(app.canvas.deleteSelected).toHaveBeenCalledOnce()
  })
})
