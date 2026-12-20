import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from 'reka-ui'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { TemplateDownloadAgentKey } from '@/platform/workflow/templates/utils/templateDownloadAgent'

import WorkflowTemplateDownloadFailure from './WorkflowTemplateDownloadFailure.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      templateWorkflows: {
        detail: {
          downloadFailedNamed: 'Download failed for {model}',
          downloadCancelledNamed: 'Download canceled for {model}',
          downloadFailedOptions:
            "The download couldn't be completed. Click for options.",
          downloadCancelledOptions:
            'The download was cancelled. Click for options.',
          retryDownload: 'Retry',
          retryDownloadNamed: 'Retry download for {model}',
          downloadFailedStatus: 'Download failed',
          downloadFailedReason: "The download couldn't be completed.",
          cancelledShort: 'Canceled',
          moreFailureOptions: 'More options for {model}',
          askAgentAboutFailure: 'Ask agent about this failure',
        },
      },
    },
  },
})

function renderFailure(
  reason: 'cancelled' | 'error',
  agent = { canAsk: ref(true), ask: vi.fn() },
) {
  const onRetry = vi.fn()
  render(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(WorkflowTemplateDownloadFailure, {
            rowId: 'model-row',
            rowName: 'model.safetensors',
            state: { attempt: 1, reason, status: 'failed' },
            onRetry,
          }),
        ),
    }),
    {
      global: {
        plugins: [i18n],
        provide: { [TemplateDownloadAgentKey]: agent },
      },
    },
  )
  return { onRetry, agent }
}

const retryButton = () =>
  screen.getByRole('button', { name: 'Retry download for model.safetensors' })
const moreButton = () =>
  screen.queryByRole('button', { name: 'More options for model.safetensors' })

describe('WorkflowTemplateDownloadFailure', () => {
  it('marks the failure with a status icon and retries in one click', async () => {
    const user = userEvent.setup()
    const { onRetry } = renderFailure('error')

    expect(screen.getByRole('img', { name: 'Download failed' })).toBeVisible()
    expect(screen.queryByText('Failed')).toBeNull()
    await user.click(retryButton())

    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('asks the agent about a failure from the more-options menu', async () => {
    const user = userEvent.setup()
    const { agent } = renderFailure('error')

    await user.click(moreButton()!)
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Ask agent about this failure',
      }),
    )

    expect(agent.ask).toHaveBeenCalledWith([
      { id: 'model-row', name: 'model.safetensors', reason: 'error' },
    ])
  })

  it('offers only Retry for a download the person cancelled', () => {
    renderFailure('cancelled')

    expect(screen.getByText('Canceled')).toBeVisible()
    expect(screen.queryByRole('img', { name: 'Download failed' })).toBeNull()
    expect(retryButton()).toBeVisible()
    expect(moreButton()).toBeNull()
  })

  it('offers only Retry when the agent is off', () => {
    renderFailure('error', { canAsk: ref(false), ask: vi.fn() })

    expect(retryButton()).toBeVisible()
    expect(moreButton()).toBeNull()
  })
})
