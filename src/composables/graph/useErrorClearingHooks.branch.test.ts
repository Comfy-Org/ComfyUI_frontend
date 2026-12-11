import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { MockInstance } from 'vitest'

import { installErrorClearingHooks } from '@/composables/graph/useErrorClearingHooks'
import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import * as missingModelScan from '@/platform/workflowErrors/missingModel/missingModelScan'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import * as executionUtil from '@/utils/executionUtil'
import {
  addSave,
  addTwoLoaderBranch,
  addWrapper,
  pickBranch,
  useBranchTestRootGraph
} from '@/utils/__tests__/branchGraphFixture'

const rootGraph = useBranchTestRootGraph()
let refresh: MockInstance<typeof app.refreshMissingModels>

beforeEach(() => {
  refresh = vi.spyOn(app, 'refreshMissingModels').mockResolvedValue({
    missingModels: [],
    confirmedCandidates: [],
    surfaced: Promise.resolve()
  })
})

function graphChanged() {
  api.dispatchCustomEvent('graphChanged', fromAny({}))
}

describe('missing model rescan when the graph changes', () => {
  it('rescans on graphChanged after each change of the wrapper pick', () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z.safetensors', Q: 'q.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    onTestFinished(installErrorClearingHooks(rootGraph()))

    wrapper.pick('Q')
    graphChanged()
    wrapper.pick('Z')
    graphChanged()

    expect(refresh).toHaveBeenCalledTimes(2)
    expect(refresh).toHaveBeenCalledWith({ silent: true, reloadDefs: false })
  })

  it.for([
    {
      change: 'the Branch node is bypassed',
      apply: ({ branch }: ReturnType<typeof addTwoLoaderBranch>) => {
        branch.mode = LGraphEventMode.BYPASS
      }
    },
    {
      change: 'an output reads the unpicked loader',
      apply: ({ b }: ReturnType<typeof addTwoLoaderBranch>) => {
        b.connect(0, addSave(rootGraph(), 'PreviewImage'), 0)
      }
    }
  ])('rescans when $change', ({ apply }) => {
    const nodes = addTwoLoaderBranch(rootGraph(), 'A')
    onTestFinished(installErrorClearingHooks(rootGraph()))

    apply(nodes)
    graphChanged()

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('rescans a pick made after a workflow load, even if it matches the previous one', () => {
    const { branch } = addTwoLoaderBranch(rootGraph(), 'A')
    onTestFinished(installErrorClearingHooks(rootGraph()))

    pickBranch(branch, 'B')
    graphChanged()
    pickBranch(branch, 'A')
    rootGraph().events.dispatch('configured')
    pickBranch(branch, 'B')
    graphChanged()

    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('rescans when a mode change arrives without a graph change', () => {
    const { branch } = addTwoLoaderBranch(rootGraph(), 'A')
    onTestFinished(installErrorClearingHooks(rootGraph()))

    branch.mode = LGraphEventMode.BYPASS
    rootGraph().onTrigger?.({
      type: 'node:property:changed',
      nodeId: branch.id,
      property: 'mode',
      oldValue: LGraphEventMode.ALWAYS,
      newValue: LGraphEventMode.BYPASS
    })

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('does not rescan when what a run needs is unchanged', () => {
    const { a } = addTwoLoaderBranch(rootGraph(), 'A')
    onTestFinished(installErrorClearingHooks(rootGraph()))

    a.widgets!.find((w) => w.name === 'ckpt_name')!.value = 'other.safetensors'
    graphChanged()

    expect(refresh).not.toHaveBeenCalled()
  })

  it('rescans when installed on a subgraph being edited', () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z.safetensors', Q: 'q.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    onTestFinished(installErrorClearingHooks(wrapper.subgraph))

    wrapper.pick('Q')
    graphChanged()

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('stops following loads once disposed', () => {
    addTwoLoaderBranch(rootGraph(), 'A')
    const dispose = installErrorClearingHooks(rootGraph())
    onTestFinished(dispose)
    const find = vi.spyOn(executionUtil, 'findBranchPrunedNodes')
    rootGraph().events.dispatch('configured')
    expect(find).toHaveBeenCalledOnce()
    find.mockClear()

    dispose()
    rootGraph().events.dispatch('configured')

    expect(find).not.toHaveBeenCalled()
  })

  it('resets after a load while installed on a subgraph', () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      { Z: 'z.safetensors', Q: 'q.safetensors' },
      'Z'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    onTestFinished(installErrorClearingHooks(wrapper.subgraph))

    wrapper.pick('Q')
    graphChanged()
    wrapper.pick('Z')
    rootGraph().events.dispatch('configured')
    wrapper.pick('Q')
    graphChanged()

    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('stops listening once disposed', () => {
    const { branch } = addTwoLoaderBranch(rootGraph(), 'A')
    installErrorClearingHooks(rootGraph())()

    pickBranch(branch, 'B')
    graphChanged()

    expect(refresh).not.toHaveBeenCalled()
  })

  it.for([
    { option: 'A', listed: ['a.safetensors'] },
    { option: 'B', listed: [] }
  ])(
    'adds an un-bypassed loader only if its option is picked: $option',
    ({ option, listed }) => {
      const { a, b } = addTwoLoaderBranch(rootGraph(), 'A')
      const loader = option === 'A' ? a : b
      loader.mode = LGraphEventMode.BYPASS
      onTestFinished(installErrorClearingHooks(rootGraph()))

      loader.mode = LGraphEventMode.ALWAYS
      rootGraph().onTrigger?.({
        type: 'node:property:changed',
        nodeId: loader.id,
        property: 'mode',
        oldValue: LGraphEventMode.BYPASS,
        newValue: LGraphEventMode.ALWAYS
      })

      const names = (useMissingModelStore().missingModelCandidates ?? []).map(
        (candidate) => candidate.name
      )
      expect(names).toEqual(listed)
    }
  )

  it.for([
    { case: 'still picked', switchTo: 'B', listed: ['b.safetensors'] },
    { case: 'no longer picked', switchTo: 'A', listed: [] }
  ])(
    'adds a model verified late only if its option is $case',
    async ({ switchTo, listed }) => {
      const { b, branch } = addTwoLoaderBranch(rootGraph(), 'B')
      b.mode = LGraphEventMode.BYPASS
      vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
        {
          nodeId: String(b.id),
          nodeType: 'CheckpointLoaderSimple',
          widgetName: 'ckpt_name',
          isAssetSupported: true,
          name: 'b.safetensors',
          isMissing: undefined
        }
      ])
      let finishVerification = () => {}
      const filter = vi.spyOn(missingModelScan, 'withoutUnpickedBranches')
      const verify = vi
        .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
        .mockImplementation(async (candidates) => {
          await new Promise<void>((resolve) => {
            finishVerification = resolve
          })
          for (const candidate of candidates) candidate.isMissing = true
        })
      onTestFinished(installErrorClearingHooks(rootGraph()))

      b.mode = LGraphEventMode.ALWAYS
      rootGraph().onTrigger?.({
        type: 'node:property:changed',
        nodeId: b.id,
        property: 'mode',
        oldValue: LGraphEventMode.BYPASS,
        newValue: LGraphEventMode.ALWAYS
      })
      pickBranch(branch, switchTo)
      const scanned = filter.mock.calls.length
      finishVerification()
      await vi.waitFor(() => expect(verify).toHaveResolved())
      await vi.waitFor(() => expect(filter).toHaveBeenCalledTimes(scanned + 1))

      const names = (useMissingModelStore().missingModelCandidates ?? []).map(
        (candidate) => candidate.name
      )
      expect(names).toEqual(listed)
    }
  )

  it('resolves the graph per scan pass, not per node inside a subgraph', () => {
    const wrapper = addWrapper(
      rootGraph(),
      rootGraph(),
      {
        V: 'v.safetensors',
        W: 'w.safetensors',
        X: 'x.safetensors',
        Y: 'y.safetensors',
        Z: 'z.safetensors'
      },
      'X'
    )
    wrapper.host.connect(0, addSave(rootGraph()), 0)
    wrapper.host.mode = LGraphEventMode.BYPASS
    onTestFinished(installErrorClearingHooks(rootGraph()))
    const find = vi.spyOn(executionUtil, 'findBranchPrunedNodes')

    wrapper.host.mode = LGraphEventMode.ALWAYS
    rootGraph().onTrigger?.({
      type: 'node:property:changed',
      nodeId: wrapper.host.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })

    expect(find.mock.calls.length).toBeGreaterThan(0)
    expect(find.mock.calls.length).toBeLessThan(5)
  })
})
