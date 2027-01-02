import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { i18n, setActiveLocale } from '@/i18n'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'

import { translateContextMenuItems } from './useContextMenuTranslation'

async function createFixture(locale: string) {
  const previousLocale = i18n.global.locale.value
  const previousPrepare = graphMenuHooks.prepareMenu
  await setActiveLocale(locale)
  graphMenuHooks.prepareMenu = translateContextMenuItems
  onTestFinished(() => {
    i18n.global.locale.value = previousLocale
    graphMenuHooks.prepareMenu = previousPrepare
    LiteGraph.closeAllContextMenus()
  })
  const graph = new LGraph()
  const canvas: LGraphCanvas = createTestCanvas(
    graph,
    createMockCanvasRenderingContext2D(),
  )
  const host = document.createElement('div')
  document.body.append(host)
  host.append(canvas.canvas)
  onTestFinished(() => {
    canvas.unbindEvents()
    host.remove()
  })
  const node = new LGraphNode('Test')
  node.addInput('first', 'INT')
  node.addOutput('second', 'INT', { removable: true })
  graph.add(node)

  return {
    node,
    user: userEvent.setup(),
    open(direction: 'input' | 'output') {
      const slot =
        direction === 'input'
          ? { input: node.inputs[0] }
          : { output: node.outputs[0] }
      vi.spyOn(node, 'getSlotInPosition').mockReturnValue({
        ...slot,
        slot: 0,
        link_pos: [0, 0],
      })
      const event = new PointerEvent('contextmenu')
      canvas.adjustMouseEvent(event)
      canvas.processContextMenu(node, event)
    },
  }
}

describe('classic slot menu actions', () => {
  it.for([
    ['en', 'Rename Slot'],
    ['zh', '重命名插槽'],
  ])('renames the selected input in %s', async ([locale, rename]) => {
    const { node, open, user } = await createFixture(locale)
    open('input')
    await user.click(screen.getByRole('menuitem', { name: rename }))
    await user.type(screen.getByRole('textbox'), 'custom label')
    await user.click(screen.getByRole('button', { name: 'OK' }))
    expect(node.inputs[0].label).toBe('custom label')
  })

  it.for([
    ['en', 'Remove Slot'],
    ['zh', '移除插槽'],
  ])('removes the selected output in %s', async ([locale, remove]) => {
    const { node, open, user } = await createFixture(locale)
    open('output')
    await user.click(screen.getByRole('menuitem', { name: remove }))
    expect(node.outputs).toHaveLength(0)
    expect(node.inputs).toHaveLength(1)
  })

  it('keeps same-label extension actions independent', async () => {
    const { node, open, user } = await createFixture('en')
    const customAction = vi.fn()
    node.getSlotMenuOptions = () => [
      { content: 'Remove Slot', callback: customAction },
    ]
    open('output')
    await user.click(screen.getByRole('menuitem', { name: 'Remove Slot' }))
    expect(customAction).toHaveBeenCalledOnce()
    expect(node.outputs).toHaveLength(1)
  })
})
