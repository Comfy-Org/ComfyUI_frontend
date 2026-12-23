import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import NodeOutputDetails from '@/platform/assets/components/details/NodeOutputDetails.vue'
import { readLineageFile } from '@/platform/assets/lineage/assetLineageApi'
import { useNodeOutputDetailsStore } from '@/platform/assets/stores/nodeOutputDetailsStore'

vi.mock(import('@/platform/assets/lineage/assetLineageApi'))

function renderDetails() {
  vi.mocked(readLineageFile).mockResolvedValue({
    status: 'ok',
    data: {
      id: 'a',
      name: 'made.png',
      created_at: '2026-12-22T00:00:00Z',
      updated_at: '2026-12-22T00:00:00Z',
      tags: ['output'],
    },
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages },
  })
  return render(NodeOutputDetails, { global: { plugins: [i18n] } })
}

describe('NodeOutputDetails', () => {
  it('shows the opened file until the user closes it', async () => {
    renderDetails()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await useNodeOutputDetailsStore().open('a')
    expect(await screen.findByRole('dialog')).toHaveTextContent('made.png')

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not bring the file back after it is removed from the page', async () => {
    const { unmount } = renderDetails()
    await useNodeOutputDetailsStore().open('a')

    unmount()
    renderDetails()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
