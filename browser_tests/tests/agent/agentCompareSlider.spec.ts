import type { AgentRunMode } from '@comfyorg/ingest-types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { agentTest, bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  COMPARE_THREAD_ID,
  compareMessages,
  compareThreads,
} from '@e2e/fixtures/data/agent/agentCompareSlider'
import {
  capturedProperties,
  hostTelemetryFixture,
} from '@e2e/fixtures/hostTelemetryFixture'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { expect, mergeTests } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

const test = mergeTests(agentTest, hostTelemetryFixture)

test.describe(
  'Agent reply before/after compare',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.beforeEach(async ({ page, agentFlagEnabled }) => {
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: {},
        features: { enable_telemetry: true },
        beforeNavigate: async (page) => {
          const comparePhotos =
            './packages/design-system/src/components/media/__fixtures__/compare'
          const runMode: AgentRunMode = {
            mode: 'ask_approval',
            credit_limit: null,
          }
          await page.route('**/api/experiment/models', (route) =>
            route.fulfill(jsonRoute([])),
          )
          await page.route('**/api/agent/threads?*', (route) =>
            route.fulfill(jsonRoute(compareThreads)),
          )
          await page.route('**/api/agent/run-mode', (route) =>
            route.fulfill(jsonRoute(runMode)),
          )
          await page.route(
            `**/api/agent/threads/${COMPARE_THREAD_ID}/messages`,
            (route) => route.fulfill(jsonRoute(compareMessages)),
          )
          await page.route(/\/api\/view\?filename=/, (route) => {
            const filename = new URL(route.request().url()).searchParams.get(
              'filename',
            )
            if (filename === 'photo.png')
              return route.fulfill({
                path: `${comparePhotos}/alhambra-before-quarter.webp`,
                contentType: 'image/webp',
              })
            if (filename === 'upscaled.png')
              return route.fulfill({
                path: `${comparePhotos}/alhambra-after.webp`,
                contentType: 'image/webp',
              })
            return route.fulfill({ path: assetPath('test_upload_image.png') })
          })
          await page.addInitScript(
            ({ key, id }) => localStorage.setItem(key, id),
            {
              key: StorageKeys.agentThread(agentStorageScope()),
              id: COMPARE_THREAD_ID,
            },
          )
        },
      })
    })

    test('compares only the paired reply image, also after a reload', async ({
      page,
      hostTelemetryWithoutBuildStamp,
    }) => {
      const shown = () =>
        capturedProperties(
          hostTelemetryWithoutBuildStamp,
          TelemetryEvents.AGENT_COMPARE_SHOWN,
        )
      const dragged = () =>
        capturedProperties(
          hostTelemetryWithoutBuildStamp,
          TelemetryEvents.AGENT_COMPARE_DRAGGED,
        )
      const metadata = { kind: 'upscale', surface: 'chat' }
      const panel = await new AgentPanel(page).open()
      const divider = panel.getByRole('slider', {
        name: enMessages.agent.compare.divider.replace(
          '{name}',
          'upscaled.png',
        ),
      })

      await test.step('Move the divider with the keyboard', async () => {
        await expect(divider).toHaveAttribute('aria-valuetext', '50%')
        await divider.press('ArrowRight')
        await expect(divider).toHaveAttribute('aria-valuetext', '55%')
        await expect.poll(shown).toEqual([metadata])
        expect(dragged()).toEqual([])
      })

      await test.step('Drag the divider without opening the inspector', async () => {
        const thumb = await requireBoundingBox(divider)
        const x = thumb.x + thumb.width / 2
        const y = thumb.y + thumb.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + 30, y, { steps: 5 })
        await page.mouse.up()
        await expect(divider).not.toHaveAttribute('aria-valuetext', '55%')
        await expect(page.getByRole('dialog')).toBeHidden()
        await expect.poll(dragged).toEqual([metadata])
        await expect(panel.getByRole('slider')).toHaveCount(1)
        await expect(
          panel.getByRole('img', { name: 'controlled.png' }),
        ).toBeVisible()

        await test.info().attach('Paired and ordinary reply tiles', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })

      await test.step('Reload the conversation and find only one comparison', async () => {
        await page.reload()
        await new AgentPanel(page).open()
        await expect(divider).toBeVisible()
        await expect(panel.getByRole('slider')).toHaveCount(1)
        await expect
          .poll(() =>
            panel
              .getByTestId('compare-image-before')
              .evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBeGreaterThan(0)
        await expect
          .poll(() =>
            panel
              .getByTestId('compare-image-after')
              .evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBeGreaterThan(0)
        await page.evaluate(async () => {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          })
          await window.__captureHostTelemetry?.({
            event: 'test:host_telemetry_barrier',
            properties: {},
          })
        })
        expect(shown()).toEqual([metadata])
      })
    })

    test('shows an ordinary image when the reply names another workspace', async ({
      page,
    }) => {
      await page.route(
        `**/api/agent/threads/${COMPARE_THREAD_ID}/messages`,
        (route) =>
          route.fulfill(
            jsonRoute(
              compareMessages.map((message) => ({
                ...message,
                content: {
                  ...message.content,
                  text:
                    typeof message.content?.text === 'string'
                      ? message.content.text.replace(
                          'upscaled.png&',
                          'upscaled.png&workspace_id=other-workspace&',
                        )
                      : message.content?.text,
                },
              })),
            ),
          ),
      )

      const panel = await new AgentPanel(page).open()
      await expect(
        panel.getByRole('img', { name: 'upscaled.png' }),
      ).toBeVisible()
      await expect(panel.getByRole('slider')).toHaveCount(0)
    })

    test('keeps the visible comparison split when closing the zoomed inspector', async ({
      page,
      hostTelemetryWithoutBuildStamp,
    }) => {
      const inspections = () =>
        capturedProperties(
          hostTelemetryWithoutBuildStamp,
          TelemetryEvents.AGENT_COMPARE_INSPECTED,
        )
      const panel = await new AgentPanel(page).open()
      const tileDivider = panel.getByRole('slider')
      const dialog = page.getByRole('dialog')
      const divider = dialog.getByRole('slider')

      await test.step('Adjust the reply comparison and open the inspector', async () => {
        await tileDivider.press('ArrowRight')
        await expect(tileDivider).toHaveAttribute('aria-valuetext', '55%')
        await panel
          .getByRole('button', { name: enMessages.agent.compare.inspect })
          .click({ position: { x: 20, y: 60 } })

        const after = dialog.getByTestId('compare-image-after')
        await expect
          .poll(() =>
            after.evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBeGreaterThan(0)
      })

      const visibleSplit =
        await test.step('Zoom while keeping the divider fixed on screen', async () => {
          const screenSplit = await divider.getAttribute('aria-valuetext')
          const transform = dialog.getByTestId('agent-compare-transform')
          const beforeZoom = await transform.getAttribute('style')
          await dialog.getByTestId('agent-compare-viewport').hover()
          await page.mouse.wheel(0, -350)
          await expect(transform).not.toHaveAttribute('style', beforeZoom ?? '')
          await expect(divider).toHaveAttribute(
            'aria-valuetext',
            screenSplit ?? '',
          )
          const split = await dialog
            .getByTestId('compare-image-before')
            .evaluate((image: HTMLImageElement) => {
              const rightInsetPercent = Number.parseFloat(
                image.style.clipPath.split(' ')[1],
              )
              const { width } = image.getBoundingClientRect()
              const rightInset = (rightInsetPercent / 100) * width
              return 100 * ((width - rightInset) / width)
            })
          expect(split).toBeLessThan(55)
          await test.info().attach('Zoomed comparison with the divider fixed', {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
          return split
        })

      await test.step('Close the inspector and keep the visible split in the reply', async () => {
        expect(inspections()).toEqual([])
        await divider.press('Escape')
        await expect(dialog).toBeHidden()
        await expect
          .poll(inspections)
          .toEqual([
            { kind: 'upscale', surface: 'chat', max_zoom_bucket: '2-4' },
          ])
        await expect
          .poll(async () =>
            Number.parseFloat(
              (await tileDivider.getAttribute('aria-valuenow')) ?? '',
            ),
          )
          .toBeCloseTo(visibleSplit)
        await test.info().attach('Tile after closing the inspector', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    })

    test('counts a divider drag in the inspector once for the comparison', async ({
      page,
      hostTelemetryWithoutBuildStamp,
    }) => {
      const dragged = () =>
        capturedProperties(
          hostTelemetryWithoutBuildStamp,
          TelemetryEvents.AGENT_COMPARE_DRAGGED,
        )
      const metadata = { kind: 'upscale', surface: 'chat' }
      const panel = await new AgentPanel(page).open()
      const dialog = page.getByRole('dialog')

      async function dragThumb(divider: ReturnType<typeof page.getByRole>) {
        const thumb = await requireBoundingBox(divider)
        const x = thumb.x + thumb.width / 2
        const y = thumb.y + thumb.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + 30, y, { steps: 5 })
        await page.mouse.up()
      }

      await test.step('Drag the divider inside the inspector', async () => {
        await panel
          .getByRole('button', { name: enMessages.agent.compare.inspect })
          .click({ position: { x: 20, y: 60 } })
        const divider = dialog.getByRole('slider')
        await expect(divider).toHaveAttribute('aria-valuetext', '50%')
        expect(dragged()).toEqual([])

        await dragThumb(divider)

        await expect(divider).not.toHaveAttribute('aria-valuetext', '50%')
        await expect.poll(dragged).toEqual([metadata])
      })

      await test.step('A later tile drag does not count the comparison again', async () => {
        await dialog.getByRole('slider').press('Escape')
        await expect(dialog).toBeHidden()
        const tileDivider = panel.getByRole('slider')
        const before = await tileDivider.getAttribute('aria-valuetext')

        await dragThumb(tileDivider)

        await expect(tileDivider).not.toHaveAttribute(
          'aria-valuetext',
          before ?? '',
        )
        await page.evaluate(() =>
          window.__captureHostTelemetry?.({
            event: 'test:host_telemetry_barrier',
            properties: {},
          }),
        )
        expect(dragged()).toEqual([metadata])
      })
    })

    test('opens the result alone from the compare tile', async ({ page }) => {
      const panel = await new AgentPanel(page).open()

      await panel
        .getByRole('button', {
          name: enMessages.agent.compare.openResult.replace(
            '{name}',
            'upscaled.png',
          ),
        })
        .click()

      await expect(
        page.getByRole('dialog').getByRole('img', { name: 'upscaled.png' }),
      ).toBeVisible()
      await test.info().attach('Result-only lightbox', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  },
)
