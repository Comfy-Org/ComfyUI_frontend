import type { ModelFolderInfo } from '@comfyorg/api-client/types'
import type { Asset } from '@comfyorg/ingest-types'
import {
  assetApiFixture,
  assetRequestIncludesTag,
} from '@e2e/fixtures/assetApiFixture'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  MODEL_TYPE_CHECKPOINT_GGUF,
  MODEL_TYPE_CHECKPOINT_LEGACY_TAG,
  MODEL_TYPE_CHECKPOINT_MID_RETAG,
  MODEL_TYPE_CHECKPOINT_NESTED,
  MODEL_TYPE_CHECKPOINT_ORPHAN,
  MODEL_TYPE_CHECKPOINT_PRE_CUTOVER,
  MODEL_TYPE_CHECKPOINT_ROOT,
  MODEL_TYPE_CHECKPOINT_SCANNED,
  MODEL_TYPE_LORA,
  MODEL_TYPE_LORA_README,
  STABLE_CHECKPOINT,
} from '@e2e/fixtures/data/assetFixtures'
import { withModels } from '@e2e/fixtures/helpers/AssetHelper'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { dispatchApiCustomEvent } from '@e2e/fixtures/utils/dispatchApiEvent'
import { expect, mergeTests } from '@playwright/test'

import { ASSETS_SEED_FAST_COMPLETE_EVENT } from '@/platform/assets/constants/assetEvents'

const test = mergeTests(comfyPageFixture, assetApiFixture)

const REGISTERED_FOLDERS: ModelFolderInfo[] = [
  { name: 'loras', folders: ['/models/loras'], extensions: [] },
  {
    name: 'checkpoints',
    folders: ['/models/checkpoints'],
    extensions: ['.safetensors', '.gguf'],
  },
]

const WALK_ASSETS: Asset[] = [
  MODEL_TYPE_CHECKPOINT_NESTED,
  MODEL_TYPE_CHECKPOINT_ROOT,
  MODEL_TYPE_CHECKPOINT_GGUF,
  MODEL_TYPE_CHECKPOINT_ORPHAN,
  MODEL_TYPE_LORA,
  MODEL_TYPE_LORA_README,
]

test.use({
  initialSettings: {
    'Comfy.ModelLibrary.UseAssetBrowser': false,
  },
})

test.describe('Model library sidebar - asset mode', () => {
  test.use({
    modelLibraryOptions: {
      folders: REGISTERED_FOLDERS,
      operators: [withModels(WALK_ASSETS)],
    },
  })

  test.beforeEach(async ({ assetApi: _, comfyPage }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      supports_model_type_tags: true,
      assets: true,
    })
    const modelWalkResponse = comfyPage.page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        assetRequestIncludesTag(response.url(), 'models'),
    )
    await comfyPage.menu.modelLibraryTab.open()
    await modelWalkResponse
    await expect(
      comfyPage.menu.modelLibraryTab.modelTree.locator('.pi-spinner'),
    ).toHaveCount(0)
  })

  test('Lists folders in backend registration order', async ({ comfyPage }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await expect(
      tab.folderNodes,
      'ordered list, not nth(): folderNodes also matches nested folders and asset mode hides empty ones',
    ).toContainText(['loras', 'checkpoints'])
  })

  test('Buckets assets only under their tagged category', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('v1-5-pruned-emaonly')).toBeVisible()
    await expect(
      tab.getLeafByLabel('detail_enhancer_v1.2'),
      'loras stays collapsed, so a visible lora leaf could only have leaked into checkpoints',
    ).toHaveCount(0)
  })

  test('Never renders the model_type: tag literal', async ({ comfyPage }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('loras').click()
    await expect(tab.getLeafByLabel('detail_enhancer_v1.2')).toBeVisible()
    await tab.getFolderByLabel('checkpoints').click()
    await tab.getFolderByLabel('SDXL').click()
    await expect(tab.getLeafByLabel('sd_xl_base_1.0')).toBeVisible()

    await expect(tab.modelTree.getByText(/model_type:/)).toHaveCount(0)
  })

  test('Hides orphan assets that have no loader path', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('v1-5-pruned-emaonly')).toBeVisible()
    await expect(
      tab.getLeafByLabel('orphaned_checkpoint'),
      'the visible sibling proves the bucket rendered, so this absence is a real skip',
    ).toHaveCount(0)
  })

  test('Eager-loads models and drops the load-all button', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await expect(tab.refreshButton).toBeVisible()
    await expect(tab.loadAllFoldersButton).toHaveCount(0)

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('v1-5-pruned-emaonly')).toBeVisible()
    await tab.getFolderByLabel('SDXL').click()
    await expect(
      tab.getLeafByLabel('sd_xl_base_1.0'),
      'loader_path subdirectories render as nested folders',
    ).toBeVisible()
  })

  test('Applies registered extension allowlists verbatim and default-filters match-all folders', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(
      tab.getLeafByLabel('flux_quantized.gguf'),
      'checkpoints registers .gguf, which the legacy fixed list hid; only .safetensors is stripped from labels',
    ).toBeVisible()

    await tab.getFolderByLabel('loras').click()
    await expect(tab.getLeafByLabel('detail_enhancer_v1.2')).toBeVisible()
    await expect(tab.getLeafByLabel('README')).toHaveCount(0)
  })

  test('Refresh seeds a backend rescan', async ({ comfyPage, assetApi }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.refreshButton.click()

    await expect
      .poll(
        () =>
          assetApi
            .getMutations()
            .find(
              (mutation) =>
                mutation.method === 'POST' &&
                mutation.endpoint.endsWith('/assets/seed'),
            )?.body,
      )
      .toEqual({ roots: ['models'] })
  })

  test('Live-updates the tree when the scan fast-phase completes', async ({
    comfyPage,
    assetApi,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('v1-5-pruned-emaonly')).toBeVisible()
    await expect(tab.getLeafByLabel('freshly_scanned')).toHaveCount(0)

    assetApi.configure(
      withModels([...WALK_ASSETS, MODEL_TYPE_CHECKPOINT_SCANNED]),
    )
    await dispatchApiCustomEvent(
      comfyPage.page,
      ASSETS_SEED_FAST_COMPLETE_EVENT,
    )

    await expect(tab.getLeafByLabel('freshly_scanned')).toBeVisible()
  })

  test('Active search results, a reactive path separate from the tree, update when the scan fast-phase completes', async ({
    comfyPage,
    assetApi,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await test.step('search an existing model so the eager load and debounced search have settled before the scan event', async () => {
      await tab.searchInput.fill('detail_enhancer')
      await expect(tab.getLeafByLabel('detail_enhancer_v1.2')).toBeVisible()
    })

    await tab.searchInput.fill('freshly')
    await expect(tab.leafNodes).toHaveCount(0)

    assetApi.configure(
      withModels([...WALK_ASSETS, MODEL_TYPE_CHECKPOINT_SCANNED]),
    )
    await dispatchApiCustomEvent(
      comfyPage.page,
      ASSETS_SEED_FAST_COMPLETE_EVENT,
    )

    await expect(tab.getLeafByLabel('freshly_scanned')).toBeVisible()
  })

  test('Placing a model fills the loader with the category-relative loader path', async ({
    comfyPage,
  }) => {
    await comfyPage.nodeOps.clearGraph()
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await tab.getFolderByLabel('SDXL').click()
    await tab.getLeafByLabel('sd_xl_base_1.0').click()

    const ghost = comfyPage.page.locator(
      '[data-node-id="preview-CheckpointLoaderSimple"]',
    )
    await expect(
      ghost,
      'the ghost preview marks arming as complete, so the zero count below proves nothing is placed before the click',
    ).toBeVisible()
    await comfyPage.expectNodeCount(0)

    const canvasBox = (await comfyPage.canvas.boundingBox())!
    await comfyPage.canvas.click({
      position: { x: canvasBox.width / 2, y: canvasBox.height / 2 },
    })

    await comfyPage.expectNodeCount(1)

    const [loader] = await comfyPage.nodeOps.getNodeRefsByType(
      'CheckpointLoaderSimple',
    )
    expect(loader).toBeDefined()
    const widget = await loader.getWidgetByName('ckpt_name')
    expect(await widget.getValue()).toBe(
      MODEL_TYPE_CHECKPOINT_NESTED.loader_path,
    )
  })
})

test.describe('Model library sidebar - asset mode enabled after the tab opens', () => {
  test.use({
    modelLibraryOptions: {
      folders: REGISTERED_FOLDERS,
      operators: [withModels(WALK_ASSETS)],
    },
  })

  test('Eager-loads the asset-backed folders', async ({
    assetApi: _,
    comfyPage,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({ assets: false })
    const tab = comfyPage.menu.modelLibraryTab
    await tab.open()
    await expect(tab.getFolderByLabel('checkpoints')).toBeVisible()

    await comfyPage.featureFlags.setServerFlagsPersistent({
      supports_model_type_tags: true,
      assets: true,
    })

    await expect(tab.getFolderLeafCount('checkpoints')).toBeVisible()
    await expect(tab.getFolderLeafCount('loras')).toBeVisible()
    await expect(tab.loadAllFoldersButton).toHaveCount(0)
  })
})

test.describe('Model library sidebar - asset mode when the walk fails', () => {
  test.use({ modelLibraryOptions: { folders: REGISTERED_FOLDERS } })

  test.beforeEach(async ({ comfyPage, assetApi }) => {
    await assetApi.mockError(500)
    await comfyPage.featureFlags.setServerFlagsPersistent({
      supports_model_type_tags: true,
      assets: true,
    })
    await comfyPage.menu.modelLibraryTab.open()
  })

  test('Degrades gracefully instead of hanging the panel', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await expect(tab.refreshButton).toBeVisible()
    await expect(tab.refreshButton).toBeEnabled()
    await expect(tab.searchInput).toBeEditable()

    await expect(tab.getFolderByLabel('checkpoints')).toBeVisible()
    await expect(
      tab.leafNodes,
      'folders still list from the folder endpoint; only their contents are missing',
    ).toHaveCount(0)

    const retriedWalk = comfyPage.page.waitForResponse(
      (response) =>
        response.url().includes('/api/assets') &&
        response.request().method() === 'GET',
    )
    await tab.getFolderByLabel('checkpoints').click()
    expect(
      (await retriedWalk).status(),
      'expanding retries the failing load; awaiting it keeps the leaf-free check from racing the reload',
    ).toBe(500)
    await expect(tab.leafNodes).toHaveCount(0)
  })
})

test.describe('Model library sidebar - asset mode before the loader_path cutover', () => {
  test.use({
    modelLibraryOptions: {
      folders: REGISTERED_FOLDERS,
      operators: [withModels([MODEL_TYPE_CHECKPOINT_PRE_CUTOVER])],
    },
  })

  test.beforeEach(async ({ assetApi: _, comfyPage }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      supports_model_type_tags: true,
      assets: true,
    })
  })

  test('Empties the tree when no walked asset carries a loader path', async ({
    comfyPage,
  }) => {
    const warnings: string[] = []
    comfyPage.page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text())
    })

    await comfyPage.menu.modelLibraryTab.open()
    const tab = comfyPage.menu.modelLibraryTab

    await expect
      .poll(
        () =>
          warnings.some((warning) => warning.includes('has no loader_path')),
        {
          message:
            'the skip warning proves the walk saw and dropped the asset, so the empty tree is not vacuous',
        },
      )
      .toBe(true)

    await expect(tab.folderNodes).toHaveCount(0)
    await expect(tab.leafNodes).toHaveCount(0)

    await expect(tab.refreshButton).toBeEnabled()
    await expect(tab.searchInput).toBeEditable()
  })
})

test.describe('Model library sidebar - asset mode with a legacy bare tag', () => {
  test.use({
    modelLibraryOptions: {
      folders: [
        {
          name: 'checkpoints',
          folders: ['/models/checkpoints'],
          extensions: ['.safetensors'],
        },
      ],
      operators: [
        withModels([
          MODEL_TYPE_CHECKPOINT_ROOT,
          MODEL_TYPE_CHECKPOINT_LEGACY_TAG,
        ]),
      ],
    },
  })

  test.beforeEach(async ({ assetApi: _, comfyPage }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      supports_model_type_tags: true,
      assets: true,
    })
  })

  test('Falls back to legacy bare-tag grouping instead of dropping the asset', async ({
    comfyPage,
  }) => {
    await comfyPage.menu.modelLibraryTab.open()
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('v1-5-pruned-emaonly')).toBeVisible()
    await expect(tab.getLeafByLabel('legacy_tagged_checkpoint')).toBeVisible()
  })
})

test.describe('Model library sidebar - asset mode with a mid-retag twin tag', () => {
  test.use({
    modelLibraryOptions: {
      folders: [
        {
          name: 'checkpoints',
          folders: ['/models/checkpoints'],
          extensions: ['.safetensors'],
        },
        {
          name: 'loras',
          folders: ['/models/loras'],
          extensions: ['.safetensors'],
        },
      ],
      operators: [
        withModels([
          MODEL_TYPE_CHECKPOINT_ROOT,
          MODEL_TYPE_CHECKPOINT_MID_RETAG,
          MODEL_TYPE_LORA,
        ]),
      ],
    },
  })

  test.beforeEach(async ({ assetApi: _, comfyPage }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      supports_model_type_tags: true,
      assets: true,
    })
    await comfyPage.menu.modelLibraryTab.open()
  })

  test('Groups a model_type-covered asset once and ignores its bare-tag twins', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeavesByLabel('mid_retag_checkpoint')).toHaveCount(1)

    await tab.getFolderByLabel('loras').click()
    await expect(
      tab.getLeafByLabel('detail_enhancer_v1.2'),
      'a real loras asset keeps the folder rendered, since asset mode hides folders that load empty',
    ).toBeVisible()

    await expect(
      tab.getLeavesInFolder('detail_enhancer_v1.2', 'loras'),
    ).toHaveCount(1)
    await expect(
      tab.getLeavesInFolder('mid_retag_checkpoint', 'loras'),
    ).toHaveCount(0)
  })
})

test.describe('Model library sidebar - asset mode on bare-tag backends', () => {
  test.use({
    modelLibraryOptions: {
      folders: [
        {
          name: 'checkpoints',
          folders: ['/models/checkpoints'],
          extensions: ['.safetensors'],
        },
      ],
      operators: [withModels([STABLE_CHECKPOINT])],
    },
  })

  test.beforeEach(async ({ assetApi: _, page }) => {
    await new FeatureFlagHelper(page).mockServerFeatures({})
  })

  test('Buckets by bare tags and names leaves from the filename', async ({
    comfyPage,
  }) => {
    await test.step("force supports_model_type_tags off so the real backend's feature_flags handshake cannot pick the mode", () =>
      comfyPage.featureFlags.setServerFlagsPersistent({
        assets: true,
        supports_model_type_tags: false,
      }))

    await comfyPage.menu.modelLibraryTab.open()
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('sd_xl_base_1.0')).toBeVisible()
  })

  test('Defaults to bare-tag bucketing when the capability flag is absent', async ({
    comfyPage,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
    await comfyPage.featureFlags.clearServerFlagsPersistent([
      'supports_model_type_tags',
    ])
    await comfyPage.menu.modelLibraryTab.open()
    const tab = comfyPage.menu.modelLibraryTab

    await tab.getFolderByLabel('checkpoints').click()
    await expect(tab.getLeafByLabel('sd_xl_base_1.0')).toBeVisible()
  })
})
