import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'

import BlankCanvasDropZone from './BlankCanvasDropZone.vue'

function dragEvent(type: string, files: File[] = []) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', {
    value: { types: ['Files'], files }
  })
  return event
}

describe('BlankCanvasDropZone', () => {
  it('appears while a file is dragged over the window', async () => {
    render(BlankCanvasDropZone, { global: { plugins: [i18n] } })
    expect(screen.queryByText('Drop to open workflow')).toBeNull()

    window.dispatchEvent(dragEvent('dragenter'))
    await nextTick()

    expect(screen.getByText('Drop to open workflow')).toBeInTheDocument()
  })

  it('takes the drop for the start screen so the app does not open it elsewhere', async () => {
    const appDrop = vi.fn()
    document.addEventListener('drop', appDrop)
    const { emitted } = render(BlankCanvasDropZone, {
      global: { plugins: [i18n] }
    })
    window.dispatchEvent(dragEvent('dragenter'))
    await nextTick()
    const file = new File(['{}'], 'portrait.json', {
      type: 'application/json'
    })

    await fireEvent(
      screen.getByTestId('blank-canvas-drop-zone'),
      dragEvent('drop', [file])
    )

    expect(emitted('drop')).toEqual([[file]])
    expect(appDrop).not.toHaveBeenCalled()
    expect(screen.queryByText('Drop to open workflow')).toBeNull()
    document.removeEventListener('drop', appDrop)
  })

  it('goes away when the drag leaves the window', async () => {
    render(BlankCanvasDropZone, { global: { plugins: [i18n] } })
    window.dispatchEvent(dragEvent('dragenter'))
    await nextTick()

    window.dispatchEvent(dragEvent('dragleave'))
    await nextTick()

    expect(screen.queryByText('Drop to open workflow')).toBeNull()
  })
})
