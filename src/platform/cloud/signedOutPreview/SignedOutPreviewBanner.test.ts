import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import SignedOutPreviewBanner from '@/platform/cloud/signedOutPreview/SignedOutPreviewBanner.vue'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'

vi.mock(import('@/platform/cloud/signedOutPreview/signUpGate'), () => ({
  blockForSignUp: vi.fn(() => true),
}))

function renderBanner() {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages },
  })
  render(SignedOutPreviewBanner, { global: { plugins: [i18n] } })
}

describe('SignedOutPreviewBanner', () => {
  it('tells the visitor they are exploring without an account', () => {
    renderBanner()

    expect(
      screen.getByText("You're exploring Comfy Cloud without an account"),
    ).toBeInTheDocument()
  })

  it('opens the sign-up dialog from its button', async () => {
    renderBanner()

    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in to run' }),
    )

    expect(blockForSignUp).toHaveBeenCalledOnce()
  })
})
