import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import AgentRemovedModelNotice from './AgentRemovedModelNotice.vue'

describe('AgentRemovedModelNotice', () => {
  it('renders the removed-model copy with no dismiss button or link', () => {
    render(AgentRemovedModelNotice, {
      global: { plugins: [i18n] }
    })

    const notice = screen.getByRole('status')
    expect(notice).toHaveTextContent(i18n.global.t('agent.removedModelNotice'))
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
