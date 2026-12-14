import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import TopbarHomeButton from './TopbarHomeButton.vue'

function renderHomeButton() {
  render(TopbarHomeButton, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages }
        })
      ]
    }
  })
}

describe('TopbarHomeButton', () => {
  it('links to the workspace home in a new tab', () => {
    vi.stubEnv('VITE_STAGING_WORKSPACE_ORIGIN', 'https://testapp.comfy.org')
    renderHomeButton()

    const link = screen.getByRole('link', { name: 'Home' })
    const url = new URL(link.getAttribute('href') ?? '')
    expect(url.origin).toBe('https://testapp.comfy.org')
    expect(url.pathname).toBe('/')
    expect(url.searchParams.get('utm_campaign')).toBe('topbar_home')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('renders nothing when no workspace origin is configured', () => {
    vi.stubEnv('VITE_STAGING_WORKSPACE_ORIGIN', undefined)
    renderHomeButton()

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
