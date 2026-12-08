import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type { ChangeTracker } from '@/scripts/changeTracker'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import {
  canHideHostInput,
  hideHostInput,
  recordUndoStep,
  showHostInput
} from './userHiddenInputs'

function setupHost() {
  const subgraph = createTestSubgraph()
  const host = createTestSubgraphNode(subgraph)
  subgraph.rootGraph.add(host)
  const source = new LGraphNode('Source')
  subgraph.add(source)
  const input = source.addInput('seed', 'INT')
  const widget = source.addWidget('number', 'seed', 1, () => {})
  input.widget = { name: widget.name }
  promoteValueWidgetViaSubgraphInput(host, source, widget)
  const hostInput = host.inputs[0]
  if (!hostInput.widgetId) throw new Error('Expected a promoted host input')
  return { host, hostInput, id: hostInput.widgetId }
}

describe('userHiddenInputs', () => {
  const tracker = { beforeChange: vi.fn(), afterChange: vi.fn() }

  beforeEach(() => {
    useCanvasStore().canvas = fromPartial({ setDirty: vi.fn() })
    vi.spyOn(useWorkflowStore(), 'activeWorkflow', 'get').mockReturnValue(
      fromPartial({
        changeTracker: fromPartial<ChangeTracker>(tracker)
      })
    )
  })

  function captureHiddenAtEachUndoStep(host: SubgraphNode, name: string) {
    const captured: boolean[] = []
    let depth = 0
    tracker.beforeChange.mockImplementation(() => {
      depth++
    })
    tracker.afterChange.mockImplementation(() => {
      if (--depth === 0) captured.push(host.isInputHidden(name))
    })
    return captured
  }

  it('records Hide and Show as their own undo steps, each after the change', () => {
    const { host, hostInput } = setupHost()
    const captured = captureHiddenAtEachUndoStep(host, hostInput.name)

    hideHostInput(host, hostInput.name)
    showHostInput(host, hostInput.name)

    expect(captured).toEqual([true, false])
  })

  it('folds nested Show calls into one undo step', () => {
    const { host, hostInput } = setupHost()
    host.hideInput(hostInput.name)
    const captured = captureHiddenAtEachUndoStep(host, hostInput.name)

    recordUndoStep(() => {
      showHostInput(host, hostInput.name)
      hideHostInput(host, hostInput.name)
      showHostInput(host, hostInput.name)
    })

    expect(captured).toEqual([false])
  })

  it('records nothing when the input is already in the requested state', () => {
    const { host, hostInput } = setupHost()

    showHostInput(host, hostInput.name)

    expect(tracker.beforeChange).not.toHaveBeenCalled()
  })

  it('leaves the node size alone on Hide and grows it to fit on Show', () => {
    const { host, hostInput } = setupHost()
    host.setSize([host.size[0], 10])
    const widthBefore = host.size[0]

    hideHostInput(host, hostInput.name)
    expect([...host.size]).toEqual([widthBefore, 10])

    showHostInput(host, hostInput.name)
    expect(host.size[1]).toBeGreaterThanOrEqual(host.computeSize()[1])
  })

  it('offers Hide only for a visible promoted input without an upstream cable', () => {
    const { host, hostInput } = setupHost()
    expect(canHideHostInput(host, hostInput)).toBe(true)

    const upstream = new LGraphNode('Upstream')
    upstream.addOutput('seed', 'INT')
    host.rootGraph.add(upstream)
    upstream.connect(0, host, 0)
    expect(canHideHostInput(host, hostInput)).toBe(false)
    host.disconnectInput(0)
    expect(canHideHostInput(host, hostInput)).toBe(true)

    host.hideInput(hostInput.name)
    expect(canHideHostInput(host, hostInput)).toBe(false)
    host.showInput(hostInput.name)
  })

  it.for([
    { reason: 'extension-suppressed', apply: suppressByExtension },
    {
      reason: 'hideInPanel',
      apply: (id: WidgetId) => {
        useWidgetValueStore().updateOptions(id, { hideInPanel: true })
      }
    }
  ])(
    'does not offer Hide for an input that is already $reason',
    ({ apply }) => {
      const { host, hostInput, id } = setupHost()
      apply(id)
      expect(canHideHostInput(host, hostInput)).toBe(false)
    }
  )
})

function suppressByExtension(id: WidgetId): void {
  const visibility = useWidgetValueStore().getWidgetVisibility(id)
  if (!visibility) throw new Error('Expected host widget visibility')
  visibility.suppression.byExtension = true
}
