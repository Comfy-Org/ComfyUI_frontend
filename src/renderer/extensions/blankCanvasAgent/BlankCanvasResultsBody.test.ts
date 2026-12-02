import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import BlankCanvasResultsBody from './BlankCanvasResultsBody.vue'
import { buildResultList } from './useBlankCanvasSearch'

function renderBody(saved: { name: string }[]) {
  const list = buildResultList({
    templates: [],
    strong: false,
    saved: saved.map(({ name }) => ({
      key: name,
      name,
      editedAt: 0,
      workflow: null
    })),
    canAskAgent: true
  })
  render(BlankCanvasResultsBody, {
    props: { list, matches: [], activeTarget: null },
    global: { plugins: [i18n] }
  })
}

describe('BlankCanvasResultsBody', () => {
  it('announces No matches when the query has no result rows', () => {
    renderBody([])

    expect(screen.getByRole('status')).toHaveTextContent('No matches')
  })

  it('leaves the label out when there are results', () => {
    renderBody([{ name: 'krea-street' }])

    expect(screen.queryByText('No matches')).toBeNull()
    expect(screen.getByText('krea-street')).toBeInTheDocument()
  })
})
