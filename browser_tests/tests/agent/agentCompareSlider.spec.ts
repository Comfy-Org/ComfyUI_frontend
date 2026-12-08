import { expect, mergeTests } from '@playwright/test'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type { AgentRunMode } from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { agentTest, bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  COMPARE_THREAD_ID,
  compareMessages,
  compareThreads
} from '@e2e/fixtures/data/agent/agentCompareSlider'
import {
  capturedProperties,
  hostTelemetryFixture
} from '@e2e/fixtures/hostTelemetryFixture'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const test = mergeTests(agentTest, hostTelemetryFixture)

const comparePhotos =
  './src/workbench/extensions/agent/components/agent/message/__fixtures__/compare'

test.describe(
  'Agent reply before/after compare',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.beforeEach(async ({ page, agentFlagEnabled }) => {
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: {},
        features: { enable_telemetry: true },
        beforeNavigate: async (page) => {
          const runMode: AgentRunMode = {
            mode: 'ask_approval',
            credit_limit: null
          }
          await page.route('**/api/experiment/models', (route) =>
            route.fulfill(jsonRoute([]))
          )
          await page.route('**/api/agent/threads?*', (route) =>
            route.fulfill(jsonRoute(compareThreads))
          )
          await page.route('**/api/agent/run-mode', (route) =>
            route.fulfill(jsonRoute(runMode))
          )
          await page.route(
            `**/api/agent/threads/${COMPARE_THREAD_ID}/messages`,
            (route) => route.fulfill(jsonRoute(compareMessages))
          )
          await page.route(/\/api\/view\?filename=/, (route) => {
            const filename = new URL(route.request().url()).searchParams.get(
              'filename'
            )
            if (filename === 'photo.png')
              return route.fulfill({
                path: `${comparePhotos}/alhambra-before-quarter.jpg`
              })
            if (filename === 'upscaled.png')
              return route.fulfill({
                path: `${comparePhotos}/alhambra-after.jpg`
              })
            return route.fulfill({ path: assetPath('test_upload_image.png') })
          })
          await page.addInitScript(
            ({ key, id }) => localStorage.setItem(key, id),
            {
              key: StorageKeys.agentThread('personal'),
              id: COMPARE_THREAD_ID
            }
          )
        }
      })
    })

    test('compares only the paired reply image, also after a reload', async ({
      page,
      hostTelemetry
    }) => {
      const shown = () =>
        capturedProperties(hostTelemetry, TelemetryEvents.AGENT_COMPARE_SHOWN)
      const dragged = () =>
        capturedProperties(hostTelemetry, TelemetryEvents.AGENT_COMPARE_DRAGGED)
      const metadata = { kind: 'upscale', surface: 'chat' }
      const panel = await new AgentPanel(page).open()
      const divider = panel.getByRole('slider', {
        name: enMessages.agent.compare.divider.replace('{name}', 'upscaled.png')
      })

      await expect(divider).toHaveAttribute('aria-valuetext', '50%')
      await divider.press('ArrowRight')
      await expect(divider).toHaveAttribute('aria-valuetext', '55%')
      await expect.poll(shown).toEqual([metadata])
      expect(dragged()).toEqual([])
      const thumb = await divider.boundingBox()
      expect(thumb).not.toBeNull()
      if (!thumb) throw new Error('Expected the comparison divider')
      await page.mouse.move(
        thumb.x + thumb.width / 2,
        thumb.y + thumb.height / 2
      )
      await page.mouse.down()
      await page.mouse.move(
        thumb.x + thumb.width / 2 + 30,
        thumb.y + thumb.height / 2,
        {
          steps: 5
        }
      )
      await page.mouse.up()
      await expect(divider).not.toHaveAttribute('aria-valuetext', '55%')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect.poll(dragged).toEqual([metadata])
      await expect(panel.getByRole('slider')).toHaveCount(1)
      await expect(
        panel.getByRole('img', { name: 'controlled.png' })
      ).toBeVisible()

      await test.info().attach('Paired and ordinary reply tiles', {
        body: await page.screenshot(),
        contentType: 'image/png'
      })

      await page.reload()
      await new AgentPanel(page).open()
      await expect(divider).toBeVisible()
      await expect(panel.getByRole('slider')).toHaveCount(1)
      for (const layer of ['before', 'after']) {
        await expect
          .poll(() =>
            panel
              .getByTestId(`reply-compare-${layer}`)
              .evaluate((image: HTMLImageElement) => image.naturalWidth)
          )
          .toBeGreaterThan(0)
      }
      await page.evaluate(async () => {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        })
        await window.__captureHostTelemetry?.({
          event: 'test:host_telemetry_barrier',
          properties: {}
        })
      })
      expect(shown()).toEqual([metadata])
    })

    test('shows an ordinary image when the reply names another workspace', async ({
      page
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
                          'upscaled.png&workspace_id=other-workspace&'
                        )
                      : message.content?.text
                }
              }))
            )
          )
      )

      const panel = await new AgentPanel(page).open()
      await expect(
        panel.getByRole('img', { name: 'upscaled.png' })
      ).toBeVisible()
      await expect(panel.getByRole('slider')).toHaveCount(0)
    })

    test('keeps the visible comparison split when closing the zoomed inspector', async ({
      page,
      hostTelemetry
    }) => {
      const inspections = () =>
        capturedProperties(
          hostTelemetry,
          TelemetryEvents.AGENT_COMPARE_INSPECTED
        )
      const panel = await new AgentPanel(page).open()
      const tileDivider = panel.getByRole('slider')
      await tileDivider.press('ArrowRight')
      await expect(tileDivider).toHaveAttribute('aria-valuetext', '55%')
      const tile = panel.getByTestId('reply-compare-frame')
      await tile.click({ position: { x: 20, y: 60 } })

      const dialog = page.getByRole('dialog')
      const divider = dialog.getByRole('slider')
      const after = dialog.getByTestId('agent-compare-after')
      await expect
        .poll(() =>
          after.evaluate((image: HTMLImageElement) => image.naturalWidth)
        )
        .toBeGreaterThan(0)
      const screenSplit = await divider.getAttribute('aria-valuetext')
      const transform = dialog.getByTestId('agent-compare-transform')
      const beforeZoom = await transform.getAttribute('style')
      await dialog.getByTestId('agent-compare-viewport').hover()
      await page.mouse.wheel(0, -350)
      await expect(transform).not.toHaveAttribute('style', beforeZoom ?? '')
      await expect(divider).toHaveAttribute('aria-valuetext', screenSplit ?? '')
      const visibleSplit = await dialog
        .getByTestId('agent-compare-before')
        .evaluate((image: HTMLImageElement) => {
          const rightInset = Number.parseFloat(
            image.style.clipPath.split(' ')[1]
          )
          const width =
            Number.parseFloat(image.style.width) || image.offsetWidth
          return 100 * (1 - rightInset / width)
        })
      expect(visibleSplit).toBeLessThan(55)
      await test.info().attach('Zoomed comparison with the divider fixed', {
        body: await page.screenshot(),
        contentType: 'image/png'
      })

      expect(inspections()).toEqual([])
      await divider.press('Escape')
      await expect(dialog).toBeHidden()
      await expect
        .poll(inspections)
        .toEqual([{ kind: 'upscale', surface: 'chat', max_zoom_bucket: '2-4' }])
      const tileSplit = await tileDivider.getAttribute('aria-valuetext')
      expect(Number.parseFloat(tileSplit ?? '')).toBeCloseTo(visibleSplit)
      await test.info().attach('Tile after closing the inspector', {
        body: await page.screenshot(),
        contentType: 'image/png'
      })
    })

    test('opens the result alone from the compare tile', async ({ page }) => {
      const panel = await new AgentPanel(page).open()

      await panel
        .getByRole('button', {
          name: enMessages.agent.compare.openResult.replace(
            '{name}',
            'upscaled.png'
          )
        })
        .click()

      await expect(
        page.getByRole('dialog').getByRole('img', { name: 'upscaled.png' })
      ).toBeVisible()
      await test.info().attach('Result-only lightbox', {
        body: await page.screenshot(),
        contentType: 'image/png'
      })
    })
  }
)
