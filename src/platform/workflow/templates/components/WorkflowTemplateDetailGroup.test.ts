import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from 'reka-ui'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { i18n } from '@/i18n'
import type { TemplateDetailGroup } from '@/platform/workflow/templates/types/templateDetail'
import { TemplateDownloadAgentKey } from '@/platform/workflow/templates/utils/templateDownloadAgent'

import WorkflowTemplateDetailGroup from './WorkflowTemplateDetailGroup.vue'

function row(id: string, status: 'failed' | 'idle') {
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
          ? { status: 'failed' as const, attempt: 1, reason: 'error' as const }
          : { status: 'idle' as const, attempt: 0 as const }
    }
  }
}

function renderGroup(rows: TemplateDetailGroup['rows']) {
  const agent = { canAsk: ref(true), ask: vi.fn() }
  const onDownloadModel = vi.fn()
  render(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(WorkflowTemplateDetailGroup, {
            group: { id: 'models', label: 'Models', rows },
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
  return { agent, onDownloadModel }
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

  it('leaves the header alone with a single failure', () => {
    renderGroup([row('a', 'failed'), row('b', 'idle')])

    expect(
      screen.queryByRole('button', { name: /downloads? failed$/ })
    ).toBeNull()
  })
})
