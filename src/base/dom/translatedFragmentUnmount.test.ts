import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'

/**
 * Browser page translation can drop the empty text nodes Vue uses as
 * fragment anchors. Vue then walks off the end of the sibling list while
 * removing the fragment and throws `Cannot read properties of null
 * (reading 'nextSibling')`, which leaves the renderer in a broken state.
 * The fix is a pnpm patch of `@vue/runtime-core` (see `patches/`).
 */
function renderWithErrors(component: object) {
  const vueErrors: unknown[] = []
  render(component, {
    global: {
      config: {
        errorHandler: (err) => {
          vueErrors.push(err)
        }
      }
    }
  })
  return vueErrors
}

function emptyTextNodes(root: Node): Text[] {
  return [...root.childNodes].filter(
    (n): n is Text => n instanceof Text && n.data === ''
  )
}

describe('unmounting a fragment after a translator removed an anchor', () => {
  it.for(['start', 'end'] as const)(
    'removes the fragment content when its %s anchor is gone',
    async (which) => {
      const show = ref(true)
      const vueErrors = renderWithErrors({
        setup: () => ({ show }),
        template: `
          <div data-testid="host"><template v-if="show"><span>Load</span><span>Image</span></template><b>tail</b></div>
        `
      })
      const host = screen.getByTestId('host')
      const [start, end] = emptyTextNodes(host)
      expect(start).toBeDefined()
      expect(end).toBeDefined()
      ;(which === 'start' ? start : end).remove()

      show.value = false
      await nextTick()

      expect(vueErrors).toEqual([])
      expect(host.textContent).toBe('tail')
    }
  )

  it('patches a keyed list of fragments after an anchor is gone', async () => {
    const items = ref(['Load', 'Save', 'Run'])
    const vueErrors = renderWithErrors({
      setup: () => ({ items }),
      template: `
        <ul data-testid="host"><template v-for="item in items" :key="item"><li>{{ item }}</li><li>!</li></template><li>tail</li></ul>
      `
    })
    const host = screen.getByTestId('host')
    // Anchors: the list fragment's start, then a start and end per item.
    // Drop Save's start anchor.
    emptyTextNodes(host)[3].remove()

    items.value = ['Load', 'Run']
    await nextTick()
    items.value = ['Run', 'Load', 'New']
    await nextTick()

    expect(vueErrors).toEqual([])
    expect(host.textContent).toBe('Run!Load!New!tail')
  })

  it('still removes an intact fragment as one range', async () => {
    const show = ref(true)
    const vueErrors = renderWithErrors({
      setup: () => ({ show }),
      template: `
        <div data-testid="host"><template v-if="show"><span>Load</span><span>Image</span></template><b>tail</b></div>
      `
    })
    const host = screen.getByTestId('host')

    show.value = false
    await nextTick()

    expect(vueErrors).toEqual([])
    expect(host.textContent).toBe('tail')
    expect(emptyTextNodes(host)).toEqual([])
  })
})
