import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import enMessages from '@/locales/en/main.json'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import type { NodeMediaPart } from '@/systems/nodePreviewSystem'
import { nodePreview } from '@/systems/nodePreviewSystem'

import NodeContent from './NodeContent.vue'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/composables/useErrorHandling'))

describe('NodeContent video removal', () => {
  it.for<{
    name: string
    outputs: NodeExecutionOutput
    remaining: NodeExecutionOutput
  }>([
    {
      name: 'typed videos next to images and audio',
      outputs: {
        images: [{ filename: 'still.png', type: 'output' }],
        video: [{ filename: 'clip.webm', type: 'output' }],
        audio: [{ filename: 'sound.flac', type: 'output' }],
      },
      remaining: {
        images: [{ filename: 'still.png', type: 'output' }],
        audio: [{ filename: 'sound.flac', type: 'output' }],
      },
    },
    {
      name: 'legacy videos sharing the images bucket',
      outputs: {
        images: [
          { filename: 'still.png', type: 'output' },
          { filename: 'clip.mp4', type: 'output' },
        ],
        audio: [{ filename: 'sound.flac', type: 'output' }],
      },
      remaining: {
        images: [{ filename: 'still.png', type: 'output' }],
        audio: [{ filename: 'sound.flac', type: 'output' }],
      },
    },
  ])(
    'preserves other media and live frames with $name',
    async ({ outputs, remaining }) => {
      const graph = createTestRootGraph()
      const node = new LGraphNode('Preview')
      graph.add(node)
      Object.assign(app, { rootGraph: graph })
      const store = useNodeOutputStore()
      const locator = createNodeLocatorId(null, node.id)
      store.setOutputsByLocatorId(locator, outputs)
      store.setNodePreviewsByLocatorId(locator, ['blob:live'])
      const harness = defineComponent({
        setup: () => () =>
          h(NodeContent, {
            nodeId: node.id,
            media: nodePreview(node).find(
              (part): part is NodeMediaPart =>
                part.kind === 'media' && part.type === 'video',
            ),
          }),
      })
      render(harness, {
        global: {
          plugins: [
            getActivePinia()!,
            createI18n({
              legacy: false,
              locale: 'en',
              messages: { en: enMessages },
            }),
          ],
        },
      })

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await user.hover(screen.getByRole('region', { name: /Video preview/i }))
      await user.click(screen.getByRole('button', { name: /Remove video/i }))

      expect(store.getNodeOutputs(node)).toMatchObject(remaining)
      expect(
        store.getNodeOutputItems(node).map(({ filename }) => filename),
      ).toEqual(['still.png', 'sound.flac'])
      expect(store.getNodePreviews(node)).toEqual(['blob:live'])
      expect(screen.queryByTestId('main-video')).not.toBeInTheDocument()
    },
  )
})
