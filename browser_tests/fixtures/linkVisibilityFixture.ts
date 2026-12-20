import { mergeTests } from '@playwright/test'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { LinkVisibilityHelper } from '@e2e/fixtures/helpers/LinkVisibilityHelper'
import { NamedOutputHelper } from '@e2e/fixtures/helpers/NamedOutputHelper'

const linkVisibilityFixture = base.extend<{
  comfyPage: ComfyPage
  linkVisibility: LinkVisibilityHelper
  namedOutputs: NamedOutputHelper
}>({
  linkVisibility: async ({ comfyPage }, use) => {
    await use(new LinkVisibilityHelper(comfyPage))
  },
  namedOutputs: async ({ comfyPage, linkVisibility }, use) => {
    await use(new NamedOutputHelper(comfyPage, linkVisibility))
  },
})

export const test = mergeTests(comfyPageFixture, linkVisibilityFixture)
