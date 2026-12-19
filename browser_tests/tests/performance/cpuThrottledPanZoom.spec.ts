import type { CDPSession } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { Renderer } from '@e2e/fixtures/helpers/PanZoomPerfHelper'
import {
  loadCenteredGraph,
  measurePan,
  measureProgress,
  reportPerf,
} from '@e2e/fixtures/helpers/PanZoomPerfHelper'

// Approximates a low-end laptop CPU. The graph loads unthrottled so the
// slowdown only applies to the measured interaction.
const CPU_THROTTLE_RATE = 4
const NODE_COUNT = 245
const TEST_TIMEOUT_MS = 300_000

async function withCpuThrottle<T>(
  comfyPage: ComfyPage,
  measure: () => Promise<T>,
): Promise<T> {
  const cdp: CDPSession = await comfyPage.page
    .context()
    .newCDPSession(comfyPage.page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE_RATE })
  try {
    return await measure()
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await cdp.detach()
  }
}

function defineThrottledTests(renderer: Renderer) {
  test(`${renderer} ${NODE_COUNT} nodes cpu ${CPU_THROTTLE_RATE}x`, async ({
    comfyPage,
  }) => {
    await loadCenteredGraph(comfyPage, renderer, NODE_COUNT)
    await comfyPage.expectNodeCount(NODE_COUNT)

    const prefix = `${renderer}-${NODE_COUNT}-cpu${CPU_THROTTLE_RATE}x`
    reportPerf(
      `${prefix} pan`,
      await withCpuThrottle(comfyPage, () =>
        measurePan(comfyPage, `${prefix}-pan`),
      ),
    )
    reportPerf(
      `${prefix} progress`,
      await withCpuThrottle(comfyPage, () =>
        measureProgress(comfyPage, `${prefix}-progress`, renderer),
      ),
    )
  })
}

test.use({ trace: 'off', video: 'off' })

test.describe(
  'Vue nodes CPU-throttled pan/progress',
  { tag: ['@perf', '@vue-nodes'] },
  () => {
    test.setTimeout(TEST_TIMEOUT_MS)
    defineThrottledTests('vue')
  },
)

test.describe(
  'LiteGraph CPU-throttled pan/progress',
  { tag: ['@perf'] },
  () => {
    test.setTimeout(TEST_TIMEOUT_MS)
    defineThrottledTests('litegraph')
  },
)
