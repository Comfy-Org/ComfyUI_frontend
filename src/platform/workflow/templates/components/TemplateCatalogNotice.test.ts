import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import TemplateCatalogNotice from './TemplateCatalogNotice.vue'

type Origin = ReturnType<typeof useWorkflowTemplatesStore>['catalogListOrigin']

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      templateWorkflows: {
        catalogNotice: {
          bundled: 'Showing the templates that came with ComfyUI.',
          cache: 'Showing templates from {date}.',
          cacheUndated: 'Showing previously saved templates.',
          retry: 'Retry',
        },
      },
    },
  },
})

function renderNotice(origin: Origin) {
  const store = useWorkflowTemplatesStore()
  store.catalogListOrigin = origin
  vi.mocked(store.retryCatalog).mockResolvedValue()
  return {
    store,
    ...render(TemplateCatalogNotice, { global: { plugins: [i18n] } }),
  }
}

describe('TemplateCatalogNotice', () => {
  it.for([
    {
      name: 'a cached list',
      origin: { source: 'cache', fetchedAt: 1796000000 } as const,
      text: /Showing templates from .*2026/,
    },
    {
      name: 'a cached list with no fetch time',
      origin: { source: 'cache' } as const,
      text: /Showing previously saved templates\./,
    },
    {
      name: 'the package',
      origin: { source: 'bundled' } as const,
      text: /Showing the templates that came with ComfyUI\./,
    },
  ])('tells the user it shows $name', ({ origin, text }) => {
    renderNotice(origin)

    expect(screen.getByTestId('template-catalog-notice')).toHaveTextContent(
      text,
    )
  })

  it.for([undefined, { source: 'catalog' } as const])(
    'stays hidden for %j',
    (origin) => {
      renderNotice(origin)

      expect(screen.queryByTestId('template-catalog-notice')).toBeNull()
    },
  )

  it('asks the store to retry', async () => {
    const user = userEvent.setup()
    const { store } = renderNotice({ source: 'bundled' })

    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(store.retryCatalog).toHaveBeenCalledOnce()
  })
})
