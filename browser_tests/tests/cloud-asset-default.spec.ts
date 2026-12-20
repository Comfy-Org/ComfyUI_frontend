import { expect } from '@playwright/test'

import type { Asset } from '@comfyorg/ingest-types'
import {
  assetRequestIncludesTag,
  createCloudAssetsFixture,
} from '@e2e/fixtures/assetApiFixture'
import {
  STABLE_CHECKPOINT,
  STABLE_CHECKPOINT_2,
} from '@e2e/fixtures/data/assetFixtures'

const CLOUD_ASSETS: Asset[] = [STABLE_CHECKPOINT, STABLE_CHECKPOINT_2]
const WAITING_FOR_WIDGET_TYPE = 'waiting:type'
const WAITING_FOR_WIDGET_VALUE = 'waiting:value'

const test = createCloudAssetsFixture(CLOUD_ASSETS)

test.describe('Asset-supported node default value', { tag: '@cloud' }, () => {
  test.afterEach(async ({ comfyPage }) => {
    await comfyPage.nodeOps.clearGraph()
  })

  test('should use first cloud asset when server default is not in assets', async ({
    cloudAssetRequests,
    comfyPage,
  }) => {
    await test.step('the checkpoint asset list is fetched and the existing widget upgrades to asset mode before a fresh node is added', async () => {
      await expect
        .poll(() =>
          cloudAssetRequests.some((url) =>
            assetRequestIncludesTag(url, 'checkpoints'),
          ),
        )
        .toBe(true)

      await expect
        .poll(
          () =>
            comfyPage.page.evaluate((waitingForWidgetType) => {
              const node = window.app!.graph.nodes.find(
                (n: { type: string }) => n.type === 'CheckpointLoaderSimple',
              )
              return (
                node?.widgets?.find(
                  (w: { name: string }) => w.name === 'ckpt_name',
                )?.type ?? waitingForWidgetType
              )
            }, WAITING_FOR_WIDGET_TYPE),
          { timeout: 10_000 },
        )
        .toBe('asset')
    })

    const nodeId = await comfyPage.page.evaluate(() => {
      const node = window.LiteGraph!.createNode('CheckpointLoaderSimple')
      window.app!.graph.add(node)
      return node!.id
    })

    await expect
      .poll(
        () =>
          comfyPage.page.evaluate(
            ({ id, waitingForWidgetType, waitingForWidgetValue }) => {
              const node = window.app!.graph.getNodeById(id)
              const widget = node?.widgets?.find(
                (w: { name: string }) => w.name === 'ckpt_name',
              )
              if (widget?.type !== 'asset') return waitingForWidgetType
              const val = String(widget.value ?? '')
              return val === 'Select model' ? waitingForWidgetValue : val
            },
            {
              id: nodeId,
              waitingForWidgetType: WAITING_FOR_WIDGET_TYPE,
              waitingForWidgetValue: WAITING_FOR_WIDGET_VALUE,
            },
          ),
        {
          timeout: 15_000,
          message:
            'fixtures carry no metadata filename, so getAssetFilename resolves to asset.name',
        },
      )
      .toBe(CLOUD_ASSETS[0].name)
  })
})
