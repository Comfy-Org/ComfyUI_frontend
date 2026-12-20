import { render, screen } from '@testing-library/vue'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, vi } from 'vitest'

import { loadTurnstile } from '@comfyorg/account-core/turnstileScript'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useThemeStore } from '@/platform/theme/themeStore'

import TurnstileWidget from './TurnstileWidget.vue'

vi.mock(import('@/platform/auth/config/turnstile'), () => ({
  getTurnstileSiteKey: () => 'site-key',
}))

vi.mock<unknown>(import('@comfyorg/account-core/turnstileScript'), () => ({
  loadTurnstile: vi.fn(() => new Promise(() => {})),
}))

function i18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages },
  })
}

describe('TurnstileWidget, mounted through the real @comfyorg/account-core component', () => {
  it('mounts the shared widget, not a stub', () => {
    const store = useThemeStore()
    store.activePresetId = 'light'
    vi.mocked(loadTurnstile).mockClear()

    render(TurnstileWidget, { global: { plugins: [i18n()] } })

    expect(
      loadTurnstile,
      'only the shared component calls the loader; a stub or a broken import never would',
    ).toHaveBeenCalledOnce()
  })

  it('renders no error alert before the challenge reports one', () => {
    const store = useThemeStore()
    store.activePresetId = 'light'

    render(TurnstileWidget, { global: { plugins: [i18n()] } })

    expect(screen.queryByRole('alert')).toBeNull()
  })
})
