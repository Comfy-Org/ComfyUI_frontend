import type { AssetItem } from '@comfyorg/assets-core/schema'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { useElementSize } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

import type { MediaAssetCardSize } from '@/platform/assets/components/mediaAssetViewOptions'
import AssetsSidebarGridView from '@/platform/assets/components/sidebar/AssetsSidebarGridView.vue'
import { mockPagedList } from '@/utils/__tests__/pagedListUtils'

vi.mock(import('@vueuse/core'), { spy: true })

beforeEach(() => {
  vi.mocked(useElementSize).mockReturnValue({
    width: ref(400),
    height: ref(200),
    stop: vi.fn(),
  })
})

const MediaAssetCardStub = defineComponent({
  name: 'MediaAssetCard',
  props: {
    showNativeVideoControls: {
      type: Boolean,
      default: true,
    },
    showDownloadButton: {
      type: Boolean,
      default: true,
    },
  },
  template:
    '<div data-testid="media-asset-card" :data-show-native-video-controls="showNativeVideoControls" :data-show-download-button="showDownloadButton" />',
})

const videoAsset: AssetItem = fromPartial({
  id: 'video-asset',
  name: 'clip.mp4',
  tags: [],
})

function renderGridView(cardSize: MediaAssetCardSize) {
  return render(AssetsSidebarGridView, {
    props: {
      assets: mockPagedList({ items: [videoAsset] }),
      isSelected: () => false,
      showOutputCount: () => false,
      getOutputCount: () => 0,
      cardSize,
      gridTemplateColumns: '1fr',
    },
    global: {
      stubs: {
        MediaAssetCard: MediaAssetCardStub,
      },
    },
  })
}

describe('AssetsSidebarGridView', () => {
  it.for([
    { cardSize: 'small', nativeControls: false, downloadButton: false },
    { cardSize: 'medium', nativeControls: false, downloadButton: true },
    { cardSize: 'large', nativeControls: true, downloadButton: true },
  ] as const)(
    'fits the card controls to $cardSize cards',
    ({ cardSize, nativeControls, downloadButton }) => {
      renderGridView(cardSize)

      const card = screen.getByTestId('media-asset-card')
      expect(card).toHaveAttribute(
        'data-show-native-video-controls',
        String(nativeControls),
      )
      expect(card).toHaveAttribute(
        'data-show-download-button',
        String(downloadButton),
      )
    },
  )
})
