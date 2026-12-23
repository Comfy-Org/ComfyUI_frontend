import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { getNodeByExecutionId } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import { testI18n } from '@/utils/__tests__/testI18n'

import MissingMediaCard from './MissingMediaCard.vue'

vi.mock(import('@/scripts/app'))

vi.mock(import('@comfyorg/litegraph/utils/graphTraversalUtil'), () => ({
  getNodeByExecutionId: vi.fn(),
}))

describe('MissingMediaCard', () => {
  it('preserves special characters in the locate button accessible name', () => {
    vi.mocked(getNodeByExecutionId).mockReturnValue(
      createMockLGraphNode({ title: 'A & B <C>' }),
    )
    const missingMediaGroups: MissingMediaGroup[] = [
      {
        mediaType: 'image',
        items: [
          {
            name: 'image.png',
            mediaType: 'image',
            representative: {
              nodeId: '1',
              nodeType: 'LoadImage',
              widgetName: 'image',
              mediaType: 'image',
              name: 'image.png',
              isMissing: true,
            },
            referencingNodes: [
              {
                nodeId: '1',
                nodeType: 'LoadImage',
                widgetName: 'image',
              },
            ],
          },
        ],
      },
    ]

    render(MissingMediaCard, {
      props: { missingMediaGroups },
      global: { plugins: [testI18n] },
    })

    expect(
      screen.getByRole('button', { name: 'Locate A & B <C> - image' }),
    ).toBeInTheDocument()
    expect(screen.queryAllByLabelText(/&(?:amp|lt|gt);/)).toHaveLength(0)
  })
})
