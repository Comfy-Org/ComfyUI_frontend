import { render, screen } from '@testing-library/vue'
import { afterAll, describe, expect, it } from 'vitest'
import {
  createApp,
  defineComponent,
  Fragment,
  h,
  nextTick,
  ref,
  setTransitionHooks,
  Teleport,
} from 'vue'
import type { TransitionHooks } from 'vue'

import { installTranslationSafeDomOps } from './translationSafeDomOps'

const installedSymbol = Symbol.for('comfy.translationSafeDomOps')
const nativeInsertBefore = Node.prototype.insertBefore
const installedDescriptor = Object.getOwnPropertyDescriptor(
  Node.prototype,
  installedSymbol,
)

function renderWithErrors(component: object) {
  const vueErrors: unknown[] = []
  render(component, {
    global: {
      config: {
        errorHandler: (err) => {
          vueErrors.push(err)
        },
      },
    },
  })
  return vueErrors
}

function emptyTextNodes(root: Node): Text[] {
  return [...root.childNodes].filter(
    (n): n is Text => n instanceof Text && n.data === '',
  )
}

function translateAnchorsAway(
  removed: 'start' | 'end' | 'both',
  start: Text,
  end: Text,
) {
  if (removed !== 'end') start.remove()
  if (removed !== 'start') end.remove()
}

function translateAllAnchorsAway(root: Node) {
  emptyTextNodes(root).forEach((anchor) => anchor.remove())
}

const Label = defineComponent({
  props: { text: { type: String, required: true } },
  setup: (props) => () => h('em', props.text),
})

describe('unmounting a fragment after a translator removed an anchor', () => {
  afterAll(() => {
    Node.prototype.insertBefore = nativeInsertBefore
    if (installedDescriptor) {
      Object.defineProperty(
        Node.prototype,
        installedSymbol,
        installedDescriptor,
      )
    } else {
      Reflect.deleteProperty(Node.prototype, installedSymbol)
    }
  })

  it.for([
    { removed: 'start', child: 'element' },
    { removed: 'end', child: 'element' },
    { removed: 'both', child: 'element' },
    { removed: 'start', child: 'component' },
    { removed: 'both', child: 'component' },
  ] as const)(
    'removes the fragment content when the $removed anchor is gone ($child children)',
    async ({ removed, child }) => {
      const show = ref(true)
      const inner =
        child === 'component'
          ? '<Label text="Load" /><Label text="Image" />'
          : '<span>Load</span><span>Image</span>'
      const vueErrors = renderWithErrors({
        components: { Label },
        setup: () => ({ show }),
        template: `<div data-testid="host"><template v-if="show">${inner}</template><b>tail</b></div>`,
      })
      const host = screen.getByTestId('host')
      const [start, end] = emptyTextNodes(host)
      expect(start).toBeDefined()
      expect(end).toBeDefined()
      translateAnchorsAway(removed, start, end)

      show.value = false
      await nextTick()

      expect(vueErrors).toEqual([])
      expect(host.textContent).toBe('tail')
    },
  )

  it('lets a teleported child finish leaving after an anchor is gone', async () => {
    const show = ref(true)
    const host = document.createElement('div')
    const target = document.createElement('section')
    const holdLeave: TransitionHooks = {
      mode: 'default',
      persisted: false,
      beforeEnter: () => {},
      enter: () => {},
      leave: () => {},
      clone: () => holdLeave,
    }
    const leaving = () => {
      const vnode = h('em', 'Leaving')
      setTransitionHooks(vnode, holdLeave)
      return vnode
    }
    const app = createApp(() =>
      show.value
        ? h(Fragment, [h(Teleport, { to: target }, [leaving()])])
        : null,
    )
    app.mount(host)
    const [fragmentStart] = emptyTextNodes(host)
    fragmentStart.remove()

    show.value = false
    await nextTick()

    expect(target.textContent).toBe('Leaving')
    app.unmount()
  })

  it('patches a keyed list of fragments after an anchor is gone', async () => {
    const items = ref(['Load', 'Save', 'Run'])
    const vueErrors = renderWithErrors({
      setup: () => ({ items }),
      template: `<ul data-testid="host"><template v-for="item in items" :key="item"><li>{{ item }}</li><li>!</li></template><li>tail</li></ul>`,
    })
    const host = screen.getByTestId('host')
    const [, , , saveStartAnchor] = emptyTextNodes(host)
    saveStartAnchor.remove()

    items.value = ['Load', 'Run']
    await nextTick()
    items.value = ['Run', 'Load', 'New']
    await nextTick()

    expect(vueErrors).toEqual([])
    expect(host.textContent).toBe('Run!Load!New!tail')
  })

  it('adds to a nested list whose fragment lost both anchors', async () => {
    installTranslationSafeDomOps()
    const items = ref(['Load', 'Save'])
    const vueErrors = renderWithErrors({
      setup: () => ({ items }),
      template: `<div><ul data-testid="list"><li v-for="item in items" :key="item">{{ item }}</li></ul></div>`,
    })
    const list = screen.getByTestId('list')
    translateAllAnchorsAway(list)

    items.value = ['Load', 'Save', 'New']
    await nextTick()

    expect(vueErrors).toEqual([])
    expect(list.textContent).toBe('LoadSaveNew')
  })

  it('leaves no fragment nodes behind when nothing was translated', async () => {
    const show = ref(true)
    const vueErrors = renderWithErrors({
      setup: () => ({ show }),
      template: `<div data-testid="host"><template v-if="show"><span>Load</span><span>Image</span></template><b>tail</b></div>`,
    })
    const host = screen.getByTestId('host')

    show.value = false
    await nextTick()

    expect(vueErrors).toEqual([])
    expect(host.textContent).toBe('tail')
    expect(emptyTextNodes(host)).toEqual([])
  })
})
