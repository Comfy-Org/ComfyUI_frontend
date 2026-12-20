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
  reason: 'error' | 'cancelled' = 'error',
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
          : { status: 'idle' as const, attempt: 0 as const },
    },
  }
}

function renderGroup(rows: TemplateDetailGroup['rows'], total?: string) {
  const agent = { canAsk: ref(true), ask: vi.fn() }
  const onDownloadModel = vi.fn()
  const currentRows = ref(rows)
  render(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(WorkflowTemplateDetailGroup, {
            group: {
              id: 'models',
              label: 'Models',
              rows: currentRows.value,
              total,
            },
            titleId: 'models-title',
            onDownloadModel,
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
  return { agent, onDownloadModel, currentRows }
}

describe('WorkflowTemplateDetailGroup with failed downloads', () => {
  it('sums up two or more failures in the header and retries them all', async () => {
    const user = userEvent.setup()
    const { onDownloadModel } = renderGroup([
      row('a', 'failed'),
      row('b', 'idle'),
      row('c', 'failed'),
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
        name: 'Ask agent about these failures',
      }),
    )

    expect(agent.ask).toHaveBeenCalledWith([
      { id: 'a', name: 'a.safetensors', reason: 'error' },
      { id: 'c', name: 'c.safetensors', reason: 'error' },
    ])
  })

  it('leaves cancelled downloads out of the failure count and Retry all', async () => {
    const user = userEvent.setup()
    const { agent, onDownloadModel } = renderGroup([
      row('a', 'failed'),
      row('b', 'failed', 'cancelled'),
      row('c', 'failed'),
    ])

    await user.click(screen.getByRole('button', { name: '2 downloads failed' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Retry all' }))
    expect(onDownloadModel.mock.calls).toEqual([['a'], ['c']])

    await user.click(screen.getByRole('button', { name: '2 downloads failed' }))
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Ask agent about these failures',
      }),
    )
    expect(agent.ask).toHaveBeenCalledWith([
      { id: 'a', name: 'a.safetensors', reason: 'error' },
      { id: 'c', name: 'c.safetensors', reason: 'error' },
    ])
  })

  it('keeps the header plain when every download was cancelled', () => {
    renderGroup(
      [row('a', 'failed', 'cancelled'), row('b', 'failed', 'cancelled')],
      '2 GB',
    )

    expect(
      screen.queryByRole('button', { name: /downloads? failed$/ }),
    ).toBeNull()
    expect(screen.getByText('2 GB')).toBeVisible()
  })

  it('sums up a single failure with Retry and an ask about it', async () => {
    const user = userEvent.setup()
    const { agent, onDownloadModel } = renderGroup([
      row('a', 'failed'),
      row('b', 'idle'),
    ])

    await user.click(screen.getByRole('button', { name: '1 download failed' }))
    expect(screen.queryByRole('menuitem', { name: 'Retry all' })).toBeNull()
    await user.click(await screen.findByRole('menuitem', { name: 'Retry' }))
    expect(onDownloadModel.mock.calls).toEqual([['a']])

    await user.click(screen.getByRole('button', { name: '1 download failed' }))
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Ask agent about this failure',
      }),
    )
    expect(agent.ask).toHaveBeenCalledWith([
      { id: 'a', name: 'a.safetensors', reason: 'error' },
    ])
  })

  it('keeps the total size next to the failure summary', () => {
    renderGroup([row('a', 'failed'), row('c', 'failed')], '39.14 GB')

    expect(
      screen.getByRole('button', { name: '2 downloads failed' }),
    ).toBeVisible()
    expect(screen.getByText('39.14 GB')).toBeVisible()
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
