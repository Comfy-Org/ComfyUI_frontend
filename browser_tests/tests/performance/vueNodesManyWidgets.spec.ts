import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import {
  centerOnGraph,
  measureLoad,
  reportPerf,
} from '@e2e/fixtures/helpers/PanZoomPerfHelper'
import type { PerfMeasurement } from '@e2e/fixtures/helpers/PerformanceHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  measureBoxSelect,
  measureHoverSweep,
  measureNodeNudges,
  measureNodeSelect,
  measurePanFlicks,
  measureZoomFlicks,
  measureZoomSteps,
} from '@e2e/fixtures/utils/gesturePerf'
import { createManyWidgetsWorkflow } from '@e2e/fixtures/utils/manyWidgetsWorkflow'

const PREFIX = 'vue-many-widgets'
const NODE_COUNT = 256
const MIN_WIDGET_ROWS = 3000
const TEST_TIMEOUT_MS = 600_000
const FAR_SCALE = 0.2
const ACTUAL_SIZE_SCALE = 1
const GRID_SPACING = 10
const TOOLTIP_DELAY_MS = 300

test.use({
  trace: 'off',
  video: 'off',
  initialSettings: {
    'Comfy.SnapToGrid.GridSize': GRID_SPACING,
    'Comfy.EnableTooltips': true,
    'LiteGraph.Node.TooltipDelay': TOOLTIP_DELAY_MS,
  },
})

test.describe(
  'Vue nodes many widgets',
  { tag: ['@perf', '@vue-nodes'] },
  () => {
    test.setTimeout(TEST_TIMEOUT_MS)

    test(`vue ${NODE_COUNT} nodes`, async ({ comfyPage }) => {
      const measure = (
        scenario: string,
        run: (name: string) => Promise<PerfMeasurement>,
      ) =>
        test.step(scenario, async () => {
          const name = `${PREFIX}-${scenario.replaceAll(' ', '-')}`
          reportPerf(`${PREFIX} ${scenario}`, await run(name))
        })

      await measure('load', (name) =>
        measureLoad(
          comfyPage,
          name,
          createManyWidgetsWorkflow(NODE_COUNT),
          'vue',
        ),
      )
      await expect
        .poll(() => comfyPage.page.getByTestId(TestIds.widgets.widget).count())
        .toBeGreaterThan(MIN_WIDGET_ROWS)

      await centerOnGraph(comfyPage, ACTUAL_SIZE_SCALE)
      await measure('pan flick 100', (name) =>
        measurePanFlicks(comfyPage, name),
      )
      await measure('zoom flick 100', (name) =>
        measureZoomFlicks(comfyPage, name),
      )
      await measure('zoom step 100', (name) =>
        measureZoomSteps(comfyPage, name),
      )
      await measure('node select 100', (name) =>
        measureNodeSelect(comfyPage, name),
      )
      await measure('node nudge 100', (name) =>
        measureNodeNudges(comfyPage, name),
      )
      await measure('box select 100', (name) =>
        measureBoxSelect(comfyPage, name),
      )
      await measure('hover sweep 100', (name) =>
        measureHoverSweep(comfyPage, name),
      )

      await centerOnGraph(comfyPage, FAR_SCALE)
      await measure('pan flick far', (name) =>
        measurePanFlicks(comfyPage, name),
      )
      await measure('zoom flick far', (name) =>
        measureZoomFlicks(comfyPage, name),
      )
      await measure('box select far', (name) =>
        measureBoxSelect(comfyPage, name),
      )
      await measure('hover sweep far', (name) =>
        measureHoverSweep(comfyPage, name),
      )
    })
  },
)
