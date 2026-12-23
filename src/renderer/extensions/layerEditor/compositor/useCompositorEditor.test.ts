import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useDialogStore } from '@/stores/dialogStore'

import { useCompositorEditor } from './useCompositorEditor'
import {
  clearCompositorLayers,
  setCompositorLayers,
} from './useCompositorLayers'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      layerEditor: { title: 'Layer editor' },
      compositor: { runWorkflowFirst: 'Run the workflow first' },
    },
  },
})

function mountComposable(): ReturnType<typeof useCompositorEditor> {
  let composable!: ReturnType<typeof useCompositorEditor>
  render(
    {
      setup() {
        composable = useCompositorEditor()
        return () => null
      },
    },
    { global: { plugins: [i18n] } },
  )
  return composable
}

describe('useCompositorEditor', () => {
  const node = new LGraphNode('Compositor')
  node.id = toNodeId(1)

  beforeEach(() => {
    clearCompositorLayers(node)
  })

  it('shows a toast and keeps the dialog closed without cached layers', () => {
    mountComposable().openCompositorEditor(node)

    expect(useToast().info).toHaveBeenCalledWith(
      'Layer editor',
      expect.objectContaining({ description: 'Run the workflow first' }),
    )
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  })

  it('shows a toast when layers are cached without a fingerprint', () => {
    setCompositorLayers(node, [
      { filename: 'a.png', subfolder: '', type: 'temp' },
    ])

    mountComposable().openCompositorEditor(node)

    expect(useToast().info).toHaveBeenCalledWith(
      'Layer editor',
      expect.objectContaining({ description: 'Run the workflow first' }),
    )
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  })

  it('opens the layer editor in compositor mode when layers are cached', () => {
    setCompositorLayers(
      node,
      [{ filename: 'a.png', subfolder: '', type: 'temp' }],
      ['hash-a'],
    )

    mountComposable().openCompositorEditor(node)

    expect(useToast().toasts).toEqual([])
    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'global-layer-editor',
        props: { node, mode: 'compositor' },
      }),
    )
  })
})
