import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import CanvasBanner from './CanvasBanner.vue'

function renderBanner(props: ComponentProps<typeof CanvasBanner>) {
  render(CanvasBanner, {
    props,
    attrs: { role: 'status' },
    slots: { title: 'Saved', actions: '<button>View</button>' },
  })
  return screen.getByRole('status')
}

describe('CanvasBanner', () => {
  it('keeps its roomy layout and stripe by default', () => {
    expect(renderBanner({ accent: 'border-l-success' })).toHaveClass(
      'gap-12',
      'p-4',
      'border-l-4',
      'border-l-success',
    )
  })

  it('tightens its padding at the small size', () => {
    const banner = renderBanner({ size: 'sm' })

    expect(banner).toHaveClass('py-1.5')
    expect(banner).not.toHaveClass('p-4')
    expect(banner).toHaveTextContent('Saved')
    expect(screen.getByRole('button', { name: 'View' })).toBeVisible()
  })

  it('has no stripe without an accent', () => {
    expect(renderBanner({ size: 'sm' })).not.toHaveClass('border-l-4')
  })
})
