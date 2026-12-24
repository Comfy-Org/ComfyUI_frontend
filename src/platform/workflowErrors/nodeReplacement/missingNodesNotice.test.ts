import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { describe, expect, it, vi } from 'vitest'

import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import {
  setMissingNodesNotice,
  showMissingNodesNotice,
} from '@/platform/workflowErrors/nodeReplacement/missingNodesNotice'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'

const NODES: MissingNodeType[] = [{ type: 'BiRefNet', isReplaceable: false }]
const ROOT = toRootGraphId('5b0c2d14-7e3f-4a8b-9c6d-1e2f3a4b5c6d')

describe(showMissingNodesNotice, () => {
  it('shows the notice a surface set in place of the error overlay, until the surface takes it back', () => {
    const notice = vi.fn()
    const restore = setMissingNodesNotice(notice)
    useMissingNodesErrorStore().surfaceMissingNodes(ROOT, NODES)
    showMissingNodesNotice(ROOT, NODES)

    expect(notice).toHaveBeenCalledWith(ROOT, NODES, 'brought_in')
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(false)

    restore()
    showMissingNodesNotice(ROOT, NODES)

    expect(notice).toHaveBeenCalledOnce()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
  })

  it('tells the notice a workflow was reopened', () => {
    const notice = vi.fn()
    const restore = setMissingNodesNotice(notice)
    showMissingNodesNotice(ROOT, NODES, 'reopened')
    restore()

    expect(notice).toHaveBeenCalledWith(ROOT, NODES, 'reopened')
  })
})
