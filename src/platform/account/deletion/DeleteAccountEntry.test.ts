import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import DeleteAccountEntry from './DeleteAccountEntry.vue'

const { showDeleteAccountDialog, distribution } = vi.hoisted(() => ({
  showDeleteAccountDialog: vi.fn(),
  distribution: { isCloud: true },
}))

vi.mock(import('@/platform/account/deletion/useDeleteAccountDialog'), () => ({
  useDeleteAccountDialog: () => ({ showDeleteAccountDialog }),
}))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderEntry(email: string | null) {
  render(DeleteAccountEntry, {
    props: { email },
    global: { plugins: [i18n] },
  })
}

describe('DeleteAccountEntry', () => {
  it('opens the delete dialog for the signed-in email on Cloud', async () => {
    distribution.isCloud = true
    renderEntry('me@example.com')

    await userEvent.click(
      screen.getByRole('button', { name: 'Delete account' }),
    )

    expect(showDeleteAccountDialog).toHaveBeenCalledWith('me@example.com')
  })

  it.for([
    ['outside Cloud', false, 'me@example.com'],
    ['without an email', true, null],
  ] as const)('points to support %s', ([, cloud, email]) => {
    distribution.isCloud = cloud
    renderEntry(email)

    expect(
      screen.queryByRole('button', { name: 'Delete account' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'support@comfy.org' }),
    ).toBeInTheDocument()
  })
})
