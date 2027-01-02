import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'

import {
  associateHistoryOutputs,
  createHistoryOutputRequests,
} from '@/platform/assets/composables/historyOutputRequests'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { api } from '@/scripts/api'

import { expandAssetsForDownload } from './assetExportPlan'

vi.mock(import('@/scripts/api'))

it('fails grouped download expansion when the selected output revision is retired', async () => {
  vi.mocked(api.getJobOutputDescriptors).mockImplementation(
    async (_id, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => resolve(undefined), {
          once: true,
        })
      }),
  )
  const metadata: OutputAssetMetadata = {
    jobId: 'target',
    subfolder: '',
    outputCount: 2,
    allOutputs: [
      {
        filename: 'preview.png',
        nodeId: '1',
        subfolder: '',
        mediaType: 'images',
        type: 'output',
      },
    ],
  }
  const asset = fromPartial<AssetItem>({
    id: 'target',
    name: 'preview.png',
    tags: ['output'],
    user_metadata: metadata,
  })
  const source = createHistoryOutputRequests()('target', [], true, 'first')
  associateHistoryOutputs(metadata, source)

  const expansion = expandAssetsForDownload([asset])
  expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(1)
  source.dispose()

  await expect(expansion).resolves.toBeUndefined()
})
