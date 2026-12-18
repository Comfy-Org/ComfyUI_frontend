import { assert, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'
import { liveNode, setupRealGraph } from '@/platform/extApi/__tests__/realGraph'
import type { DispatchResult, NodeId } from '@/platform/extApi/types'
import {
  nodeEdits,
  provideDocumentReaders
} from '@/platform/nodeApi/shared/edits'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

type RealGraph = Awaited<ReturnType<typeof setupRealGraph>>

const PACK = 'lock-pack'

async function setup() {
  const real = await setupRealGraph()
  provideDocumentReaders((uid) => real.runtime.getDocumentReader(uid))
  return real
}

function recordOf({ document, sourceId }: RealGraph) {
  const record = document.queryNodes().find(({ id }) => id === sourceId)
  assert(record)
  return record
}

function pngFile(): File {
  return new File([], 'image.png', { type: 'image/png' })
}

function allRefused(results: readonly DispatchResult[]) {
  expect(results.length).toBeGreaterThan(0)
  for (const result of results) {
    expect(result).toMatchObject({ ok: false, reason: 'edit_not_allowed' })
  }
}

it('preserves the receiver of a legacy resolver method', async () => {
  const real = await setup()
  class Route {
    readonly id = 'legacy-route'
    readonly nodeTypes = ['ModelNode']
    private readonly input = 22
    resolve() {
      return { overrides: { value: this.input } }
    }
  }
  real.runtime.v4Migration.registerLegacyVirtualResolver(
    real.runtime.packContext(PACK),
    new Route()
  )
  expect(
    real.runtime.promptPipeline.resolveLegacyVirtualNode(
      real.document,
      recordOf(real)
    )
  ).toEqual({ omitFromPrompt: false, overrides: { value: 22 } })
})

describe('host entries that run a locked callback, rows 1 to 3', () => {
  it.for<{
    name: string
    trigger: (real: RealGraph, attempt: () => void) => unknown
  }>([
    {
      name: 'present.forNode',
      trigger: (real, attempt) => {
        real.runtime.packContext(PACK).present.forNode('ModelNode', () => {
          attempt()
          return {}
        })
        return real.runtime.presentation.evaluateNode(recordOf(real))
      }
    },
    {
      name: 'a menu action when and label',
      trigger: (real, attempt) => {
        real.runtime.packContext(PACK).menus.addAction({
          target: 'canvas',
          id: 'locked',
          when: () => {
            attempt()
            return true
          },
          label: () => {
            attempt()
            return 'Locked'
          },
          run: () => {}
        })
        return real.runtime.registries.collectMenuActions('canvas', {
          doc: real.document,
          selectedNodeIds: []
        })
      }
    },
    {
      name: 'a widget presentation rule',
      trigger: (real, attempt) => {
        real.runtime
          .packContext(PACK)
          .rules.registerWidgetPresentationRule(() => {
            attempt()
            return undefined
          })
        const record = recordOf(real)
        return real.runtime.registries.evaluateWidgetPresentation(
          record,
          record.widgets[0]
        )
      }
    },
    {
      name: 'canDrop, asked before and at a drop',
      trigger: async (real, attempt) => {
        real.runtime.packContext(PACK).rules.registerNodeDropHandler({
          nodeTypes: ['ModelNode'],
          canDrop: () => {
            attempt()
            return false
          },
          onDrop: () => false
        })
        real.runtime.registries.canDropOnNode('ModelNode', pngFile())
        await real.runtime.registries.dispatchNodeDrop(
          real.document,
          real.sourceId,
          'ModelNode',
          pngFile()
        )
      }
    },
    {
      name: 'a prompt transform',
      trigger: (real, attempt) => {
        real.runtime.packContext(PACK).queue.registerPromptTransform({
          id: 'locked',
          stage: 'prepare',
          transform: ({ value }) => {
            attempt()
            return value
          }
        })
        const record = recordOf(real)
        return real.runtime.promptPipeline.runWidgetTransforms(
          {
            doc: real.document,
            node: record,
            widget: record.widgets[0],
            widgetMeta: {},
            value: record.widgets[0].value ?? null
          },
          (packId) =>
            real.runtime.createPromptTransformContext(
              packId,
              real.document.info.uid,
              new AbortController().signal
            )
        )
      }
    },
    {
      name: 'the legacy resolver',
      trigger: (real, attempt) => {
        real.runtime.v4Migration.registerLegacyVirtualResolver(
          real.runtime.packContext(PACK),
          {
            id: 'locked',
            nodeTypes: ['ModelNode'],
            resolve: () => {
              attempt()
              return undefined
            }
          }
        )
        return real.runtime.promptPipeline.resolveLegacyVirtualNode(
          real.document,
          recordOf(real)
        )
      }
    }
  ])(
    'refuses an edit inside $name and changes nothing',
    async ({ trigger }) => {
      const real = await setup()
      const results: DispatchResult[] = []

      await trigger(real, () =>
        results.push(nodeEdits.setTitle(real.sourceId, 'Locked'))
      )

      allRefused(results)
      expect(liveNode(real.sourceId).title).toBe('Model Node')
      expect(real.tracker.undoQueue).toHaveLength(0)
    }
  )
})

describe('host entries that run an execution callback, row 4', () => {
  it.for<{
    name: string
    trigger: (
      harness: ReturnType<typeof createTestExtApiHost>,
      attempt: () => void,
      nodeId: NodeId
    ) => void
  }>([
    {
      name: 'queue.onExecutionStart',
      trigger: (harness, attempt) => {
        harness.runtime.packContext(PACK).queue.onExecutionStart(attempt)
        harness.emitExecutionStart()
      }
    },
    {
      name: 'queue.onNodeExecuting',
      trigger: (harness, attempt, nodeId) => {
        harness.runtime.packContext(PACK).queue.onNodeExecuting(attempt)
        harness.emitNodeExecuting(nodeId)
      }
    },
    {
      name: 'queue.onNodeExecuted',
      trigger: (harness, attempt, nodeId) => {
        harness.runtime.packContext(PACK).queue.onNodeExecuted(attempt)
        harness.emitNodeExecuted(nodeId)
      }
    },
    {
      name: 'queue.onNodePreview',
      trigger: (harness, attempt, nodeId) => {
        harness.runtime.packContext(PACK).queue.onNodePreview(attempt)
        harness.emitNodePreview(nodeId)
      }
    }
  ])('refuses an edit inside $name', ({ trigger }) => {
    const harness = createTestExtApiHost({
      nodes: [{ id: 'n:1', type: 'ModelNode' }]
    })
    provideDocumentReaders((uid) => harness.runtime.getDocumentReader(uid))
    const results: DispatchResult[] = []

    const nodeId = harness.runtime
      .getActiveDocumentReader()
      ?.queryNodes()[0]?.id
    assert(nodeId)
    trigger(
      harness,
      () => results.push(nodeEdits.setTitle(nodeId, 'Locked')),
      nodeId
    )

    allRefused(results)
    harness.dispose()
  })
})

describe('host entries that run a user action, row 6', () => {
  it.for<{
    name: string
    trigger: (real: RealGraph, act: () => void) => Promise<unknown>
  }>([
    {
      name: 'a command handler',
      trigger: (real, act) => {
        const ctx = real.runtime.packContext(PACK)
        ctx.commands.register({ id: `${PACK}.act`, label: 'Act', run: act })
        return ctx.commands.run(`${PACK}.act`)
      }
    },
    {
      name: 'onDrop',
      trigger: (real, act) => {
        real.runtime.packContext(PACK).rules.registerNodeDropHandler({
          nodeTypes: ['ModelNode'],
          canDrop: () => true,
          onDrop: () => {
            act()
            return true
          }
        })
        return real.runtime.registries.dispatchNodeDrop(
          real.document,
          real.sourceId,
          'ModelNode',
          pngFile()
        )
      }
    },
    {
      name: 'onNodeDoubleClick',
      trigger: async (real, act) => {
        real.runtime.packContext(PACK).rules.onNodeDoubleClick(act)
        real.runtime.registries.dispatchNodeDoubleClick(
          real.document,
          real.sourceId
        )
      }
    }
  ])('makes the edits of $name one undo step', async ({ trigger }) => {
    const real = await setup()

    await trigger(real, () => {
      nodeEdits.setTitle(real.sourceId, 'First')
      nodeEdits.setTitle(real.targetId, 'Second')
    })

    expect(liveNode(real.targetId).title).toBe('Second')
    expect(real.tracker.undoQueue).toHaveLength(1)
  })
})
