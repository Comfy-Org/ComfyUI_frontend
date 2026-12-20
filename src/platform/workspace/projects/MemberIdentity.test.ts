import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import MemberIdentity from '@/platform/workspace/projects/MemberIdentity.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

describe('MemberIdentity', () => {
  it.for([
    ['ada lovelace', 'A'],
    ['😀 Smile', '😀'],
    ['', '?'],
  ])('shows %j with the initial %s', ([name, initial]) => {
    render(MemberIdentity, {
      props: { name, email: 'x@example.com' },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText(initial)).toBeInTheDocument()
  })

  function renderIdentity(props: {
    name: string
    email: string
    you?: boolean
  }) {
    render(MemberIdentity, { props, global: { plugins: [i18n] } })
    return userEvent.setup()
  }

  it('keeps (You) outside the truncated name', () => {
    renderIdentity({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      you: true,
    })

    expect(screen.getByText('Ada Lovelace')).toHaveTextContent(/^Ada Lovelace$/)
    expect(screen.getByText('(g.you)')).toBeVisible()
  })

  it.for(['Ada Lovelace', 'ada@example.com'])(
    'shows the full %s in a tooltip on hover',
    async (text) => {
      const user = renderIdentity({
        name: 'Ada Lovelace',
        email: 'ada@example.com',
      })

      await user.hover(screen.getByText(text))

      expect(await screen.findByTestId('tooltip-text')).toHaveTextContent(text)
    },
  )

  it('shows the email line only when it differs from the name', () => {
    renderIdentity({ name: 'ada@example.com', email: 'ada@example.com' })

    expect(screen.getAllByText('ada@example.com')).toHaveLength(1)
  })
})
