import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import MemberIdentity from '@/platform/workspace/projects/MemberIdentity.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

describe('MemberIdentity', () => {
  it.for([
    ['ada lovelace', 'A'],
    ['😀 Smile', '😀'],
    ['', '?']
  ])('shows %j with the initial %s', ([name, initial]) => {
    render(MemberIdentity, {
      props: { name, email: 'x@example.com' },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText(initial)).toBeInTheDocument()
  })
})
