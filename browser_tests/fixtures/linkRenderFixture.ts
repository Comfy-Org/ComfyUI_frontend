import { mergeTests } from '@playwright/test'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { LinkRenderHelper } from '@e2e/fixtures/helpers/LinkRenderHelper'

const linkRenderFixture = base.extend<{
  comfyPage: ComfyPage
  linkRender: LinkRenderHelper
}>({
  linkRender: async ({ comfyPage }, use) => {
    await use(new LinkRenderHelper(comfyPage))
  }
})

export const test = mergeTests(comfyPageFixture, linkRenderFixture)
