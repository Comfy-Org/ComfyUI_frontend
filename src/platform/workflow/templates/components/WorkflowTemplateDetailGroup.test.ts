import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from 'reka-ui'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import type { TemplateDetailGroup } from '@/platform/workflow/templates/types/templateDetail'
import { TemplateDownloadAgentKey } from '@/platform/workflow/templates/utils/templateDownloadAgent'

import WorkflowTemplateDetailGroup from './WorkflowTemplateDetailGroup.vue'

function row(
  id: string,
  status: 'failed' | 'idle',
  reason: 'error' | 'cancelled' = 'error'
) {
  return {
    id,
    kind: 'model' as const,
    name: `${id}.safetensors`,
    description: 'VAE · 1 GB',
    status: {
      kind: 'downloadable' as const,
      label: 'Download',
      downloadState:
        status === 'failed'
          ? { status: 'failed' as const, attempt: 1, reason }
          : { status: 'idle' as const, attempt: 0 as const }
    }
  }
}

function renderGroup(rows: TemplateDetailGroup['rows']) {
  const agent = { canAsk: ref(true), ask: vi.fn() }
  const onDownloadModel = vi.fn()
  const currentRows = ref(rows)
  render(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(WorkflowTemplateDetailGroup, {
            group: { id: 'models', label: 'Models', rows: currentRows.value },
            titleId: 'models-title',
            onDownloadModel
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
  return { agent, onDownloadModel, currentRows }
}

describe('WorkflowTemplateDetailGroup with failed downloads', () => {
  it('sums up two or more failures in the header and retries them all', async () => {
    const user = userEvent.setup()
    const { onDownloadModel } = renderGroup([
      row('a', 'failed'),
      row('b', 'idle'),
      row('c', 'failed')
    ])

    await user.click(screen.getByRole('button', { name: '2 downloads failed' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Retry all' }))

    expect(onDownloadModel.mock.calls).toEqual([['a'], ['c']])
  })

  it('asks the agent about all the failures at once', async () => {
    const user = userEvent.setup()
    const { agent } = renderGroup([row('a', 'failed'), row('c', 'failed')])

    await user.click(screen.getByRole('button', { name: '2 downloads failed' }))
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Ask agent about these failures'
      })
    )

    expect(agent.ask).toHaveBeenCalledWith([
      { name: 'a.safetensors', reason: 'error' },
      { name: 'c.safetensors', reason: 'error' }
    ])
  })

  it('asks the agent only about downloads that failed, not ones the person cancelled', async () => {
    const user = userEvent.setup()
    const { agent } = renderGroup([
      row('a', 'failed'),
      row('b', 'failed', 'cancelled'),
      row('c', 'failed')
    ])

    await user.click(screen.getByRole('button', { name: '3 downloads failed' }))
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Ask agent about these failures'
      })
    )

    expect(agent.ask).toHaveBeenCalledWith([
      { name: 'a.safetensors', reason: 'error' },
      { name: 'c.safetensors', reason: 'error' }
    ])
  })

  it('offers only Retry all when every download was cancelled', async () => {
    const user = userEvent.setup()
    renderGroup([
      row('a', 'failed', 'cancelled'),
      row('b', 'failed', 'cancelled')
    ])

    await user.click(screen.getByRole('button', { name: '2 downloads failed' }))

    expect(
      await screen.findByRole('menuitem', { name: 'Retry all' })
    ).toBeVisible()
    expect(
      screen.queryByRole('menuitem', { name: 'Ask agent about these failures' })
    ).toBeNull()
  })

  it('leaves the header alone with a single failure', () => {
    renderGroup([row('a', 'failed'), row('b', 'idle')])

    expect(
      screen.queryByRole('button', { name: /downloads? failed$/ })
    ).toBeNull()
  })

  it('announces a failure through a live region that was already mounted', async () => {
    const { currentRows } = renderGroup([row('a', 'idle')])
    const region = screen.getByTestId('download-failure-announcer')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent('')

    currentRows.value = [row('a', 'failed')]
    await nextTick()

    expect(screen.getByTestId('download-failure-announcer')).toBe(region)
    expect(region).toHaveTextContent('Download failed for a.safetensors')
  })
})
