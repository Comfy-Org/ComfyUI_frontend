import type { Page, Request, WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import type { NodeError } from '@comfyorg/api-client/types'
import type { UploadImageResponse } from '@comfyorg/ingest-types'

import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

import type { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

type AgentComposerStore = ReturnType<typeof useAgentComposerStore>

export const SUMMARY_LINE =
  /^1\. \[Execution failure\][^\n]*: Synthetic sampler failure[^\n]*$/m
export const INLINE_DETAILS =
  /^ {3}Details: RuntimeError: Synthetic sampler failure/m
export const VALIDATION_DETAILS = 'Synthetic prompt validation detail 24977'
export const VALIDATION_INLINE_DETAILS = new RegExp(
  `^ {3}Details: ${VALIDATION_DETAILS}`,
  'm',
)
export const PROMPT_VALIDATION_ERRORS: Record<string, NodeError> = {
  '6': {
    class_type: 'CLIPTextEncode',
    dependent_outputs: [],
    errors: [
      {
        type: 'invalid_input_type',
        message: 'Synthetic prompt validation failure',
        details: VALIDATION_DETAILS,
        extra_info: { input_name: 'text' },
      },
    ],
  },
}
export const UPLOADED_REPORT = 'ksampler-report.md'
export const SYNTHETIC_SECRET = 'e2e-synthetic-secret-24768'
export const SYNTHETIC_LOG_LINE = 'synthetic-server-log-24768'
export const REPORT_UNAVAILABLE =
  'The full error report could not be attached. The agent will get the error summary only.'
const SYNTHETIC_MESSAGE = `Synthetic sampler failure token=${SYNTHETIC_SECRET}`
export const OVERSIZED_MESSAGE = `Synthetic sampler failure ${'x'.repeat(2_200_000)}`

export function readPendingErrorReport(page: Page) {
  return page.evaluate(() => {
    const composer = document
      .getElementById('vue-app')
      ?.__vue_app__?.config.globalProperties.$pinia._s.get('agentComposer') as
      | AgentComposerStore
      | undefined
    if (!composer) throw new Error('Agent composer store is not mounted')
    const pending = composer.attachments.find(
      (attachment) => attachment.uploading,
    )
    const chipId = composer.errorChipId
    if (!pending || !chipId) throw new Error('Expected a pending error report')
    return { attachmentId: pending.id, chipId }
  })
}

export function readCompletedErrorReport(
  page: Page,
  { attachmentId, chipId }: { attachmentId: string; chipId: string },
) {
  return page.evaluate(
    ({ attachmentId, chipId }) => {
      const composer = document
        .getElementById('vue-app')
        ?.__vue_app__?.config.globalProperties.$pinia._s.get(
          'agentComposer',
        ) as AgentComposerStore | undefined
      if (!composer) throw new Error('Agent composer store is not mounted')
      const attachment = composer
        .attachmentsOwning(attachmentId)
        ?.find((attachment) => attachment.id === attachmentId)
      return !attachment?.uploading && attachment?.errorReportChipId === chipId
        ? attachment.ref
        : null
    },
    { attachmentId, chipId },
  )
}

type ErrorReportFixtures = {
  uploads: Request[]
  failKSampler: (
    message?: string,
    nodeErrors?: Record<string, NodeError>,
  ) => Promise<void>
  askAgentFromErrorsTab: () => Promise<void>
}

export const agentErrorReportTest = mergeTests(
  agentTest,
  webSocketFixture,
).extend<ErrorReportFixtures>({
  uploads: async ({ page }, use) => {
    const uploads: Request[] = []
    await page.route('**/api/upload/image', async (route) => {
      uploads.push(route.request())
      const response: UploadImageResponse = {
        name: UPLOADED_REPORT,
        subfolder: '',
        type: 'input',
      }
      return route.fulfill(jsonRoute(response))
    })
    await page.route('**/api/logs', (route) =>
      route.fulfill({ contentType: 'text/plain', body: SYNTHETIC_LOG_LINE }),
    )
    await use(uploads)
  },
  failKSampler: async ({ comfyPage, getWebSocket }, use) => {
    await use(async (message = SYNTHETIC_MESSAGE, nodeErrors = {}) => {
      const ws: WebSocketRoute = await getWebSocket()
      const jobId = await new ExecutionHelper(comfyPage, ws).run({
        nodeErrors,
      })
      ws.send(
        JSON.stringify({
          type: 'execution_error',
          data: {
            prompt_id: jobId,
            timestamp: Date.now(),
            node_id: '3',
            node_type: 'KSampler',
            executed: [],
            exception_type: 'RuntimeError',
            exception_message: message,
            traceback: [`RuntimeError: ${message}`],
            current_inputs: {},
            current_outputs: {},
          },
        }),
      )
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay),
      ).toBeVisible()
      await openErrorsTab(comfyPage)
    })
  },
  askAgentFromErrorsTab: async ({ page, agentPanel }, use) => {
    await use(async () => {
      await page.getByTestId('errors-footer-ask-agent').click()
      await expect(agentPanel.root).toBeVisible()
      await expect(page.getByTestId('error-reference-chip')).toBeVisible()
    })
  },
})

export const delayedStatsTest = agentErrorReportTest.extend<{
  delayedStats: { requested: Promise<void>; release: () => void }
}>({
  delayedStats: [
    async ({ page }, use) => {
      let markRequested = () => {}
      const requested = new Promise<void>((resolve) => {
        markRequested = resolve
      })
      let release = () => {}
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      let bootRequest = true
      await page.route('**/api/system_stats', async (route) => {
        if (bootRequest) {
          bootRequest = false
          return route.fulfill({ status: 503, body: '' })
        }
        markRequested()
        await released
        return route.fallback()
      })
      try {
        await use({ requested, release })
      } finally {
        release()
      }
    },
    { auto: true },
  ],
})
