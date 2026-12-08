import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { primitiveComboNodeDef } from '@e2e/fixtures/data/primitiveComboNodeDef'
import { routeObjectInfoFromSetupApi } from '@e2e/fixtures/utils/objectInfo'

/** `comfyPageFixture` with the backend `PrimitiveCombo` node added to `object_info`. */
export const primitiveComboFixture = comfyPageFixture.extend({
  page: async ({ page }, use) => {
    const unroute = await routeObjectInfoFromSetupApi(page, (objectInfo) => {
      objectInfo.PrimitiveCombo = primitiveComboNodeDef
    })
    try {
      await use(page)
    } finally {
      await unroute()
    }
  }
})
