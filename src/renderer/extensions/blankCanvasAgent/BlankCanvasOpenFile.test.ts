import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'

describe('BlankCanvasOpenFile', () => {
  it.for(['card', 'button'] as const)(
    'opens the file picker when the %s is clicked',
    async (as) => {
      const click = vi.spyOn(HTMLInputElement.prototype, 'click')
      click.mockClear()
      render(BlankCanvasOpenFile, {
        props: { as },
        global: { plugins: [i18n] }
      })

      await userEvent.click(screen.getByRole('button', { name: /Open a file/ }))

      expect(click).toHaveBeenCalledOnce()
    }
  )

  it('hands over the picked file', async () => {
    const { emitted } = render(BlankCanvasOpenFile, {
      global: { plugins: [i18n] }
    })
    const file = new File(['{}'], 'portrait.json', {
      type: 'application/json'
    })

    await userEvent.upload(
      screen.getByTestId('blank-canvas-open-file-input'),
      file
    )

    expect(emitted('open')).toEqual([[file]])
  })
})
