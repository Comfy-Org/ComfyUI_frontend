import { expect, mergeTests } from '@playwright/test'

import type { ListAssetsResponse } from '@comfyorg/ingest-types'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  STABLE_INPUT_IMAGE,
  STABLE_OUTPUT
} from '@e2e/fixtures/data/assetFixtures'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

const outputAsset = {
  ...STABLE_OUTPUT,
  name: 'enabled-output.png',
  preview_url: '/api/view?filename=enabled-output.png&type=output'
}

const inputAsset = {
  ...STABLE_INPUT_IMAGE,
  name: 'enabled-input.png',
  preview_url: '/api/view?filename=enabled-input.png&type=input'
}

const assetsApiParityFixture = base.extend<{ assetApiRequests: URL[] }>({
  assetApiRequests: [
    async ({ page }, use) => {
      const requests: URL[] = []
      const pattern = /\/api\/assets(?:\?.*)?$/
      await page.route(pattern, async (route) => {
        const url = new URL(route.request().url())
        requests.push(url)
        const assets =
          url.searchParams.get('tags_any') === 'input'
            ? [inputAsset]
            : [outputAsset]
        const response = {
          assets,
          total: assets.length,
          has_more: false
        } satisfies ListAssetsResponse
        await route.fulfill({ json: response })
      })
      await use(requests)
      await page.unroute(pattern)
    },
    { auto: true }
  ]
})

export const test = mergeTests(comfyPageFixture, assetsApiParityFixture)

export function expectSharedQueryContract(requests: URL[]) {
  const outputRequest = requests.find((url) =>
    url.searchParams.get('tags_any')?.includes('output')
  )
  const inputRequest = requests.find(
    (url) => url.searchParams.get('tags_any') === 'input'
  )
  expect(outputRequest?.searchParams.get('tags_any')).toBe('output,temp')
  expect(outputRequest?.searchParams.get('tags_none')).toBe('missing')
  expect(inputRequest?.searchParams.get('tags_any')).toBe('input')
  expect(inputRequest?.searchParams.get('tags_none')).toBe('missing')
}
