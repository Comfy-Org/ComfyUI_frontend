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
          downloadCancelledNamed: 'Download cancelled for {model}',
          downloadFailedOptions:
            "The download couldn't be completed. Click for options.",
          downloadCancelledOptions:
            'The download was cancelled. Click for options.',
          retryDownload: 'Retry',
          askAgentAboutFailure: 'Ask agent about this failure'
        }
      }
    }
  }
})

function renderFailure(
  reason: 'cancelled' | 'error',
  agent = { canAsk: ref(true), ask: vi.fn() }
) {
  const onRetry = vi.fn()
  render(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(WorkflowTemplateDownloadFailure, {
            rowName: 'model.safetensors',
            state: { attempt: 1, reason, status: 'failed' },
            onRetry
          })
        )
    }),
    {
      global: {
        plugins: [i18n],
        provide: { [TemplateDownloadAgentKey]: agent }
      }
    }
  )
  return { onRetry, agent }
}

const failureButton = () =>
  screen.getByRole('button', { name: 'Download failed for model.safetensors' })

describe('WorkflowTemplateDownloadFailure', () => {
  it('explains the failure on hover', async () => {
    const user = userEvent.setup()
    renderFailure('error')

    await user.hover(failureButton())

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "The download couldn't be completed. Click for options."
    )
  })

  it('retries from the menu', async () => {
    const user = userEvent.setup()
    const { onRetry } = renderFailure('error')

    await user.click(failureButton())
    await user.click(await screen.findByRole('menuitem', { name: 'Retry' }))

    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('asks the agent about this failure from the menu', async () => {
    const user = userEvent.setup()
    const { agent } = renderFailure('cancelled')

    await user.click(
      screen.getByRole('button', {
        name: 'Download cancelled for model.safetensors'
      })
    )
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Ask agent about this failure'
      })
    )

    expect(agent.ask).toHaveBeenCalledWith([
      { name: 'model.safetensors', reason: 'cancelled' }
    ])
  })

  it('offers only Retry when the agent is off', async () => {
    const user = userEvent.setup()
    renderFailure('error', { canAsk: ref(false), ask: vi.fn() })

    await user.click(failureButton())

    expect(await screen.findByRole('menuitem', { name: 'Retry' })).toBeVisible()
    expect(
      screen.queryByRole('menuitem', { name: 'Ask agent about this failure' })
    ).toBeNull()
  })

  it('announces the failure to screen readers', () => {
    renderFailure('error')

    expect(screen.getByRole('status')).toHaveTextContent(
      'Download failed for model.safetensors'
    )
  })
})
