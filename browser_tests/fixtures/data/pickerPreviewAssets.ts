import type { Asset } from '@comfyorg/ingest-types'

import {
  STABLE_CHECKPOINT,
  STABLE_INPUT_IMAGE
} from '@e2e/fixtures/data/assetFixtures'

export const PREVIEW_CHECKPOINT: Asset = {
  ...STABLE_CHECKPOINT,
  preview_url: '/api/view?filename=checkpoint-preview.png&type=input'
}

export const HDR_PICKER_INPUT: Asset = {
  ...STABLE_INPUT_IMAGE,
  id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  name: 'studio-light.exr',
  mime_type: 'image/x-exr',
  preview_url: '/api/view?filename=studio-light.exr&type=input'
}
