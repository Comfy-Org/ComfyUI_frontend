import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { i18n } from '@/i18n'

import StartScreenResults from './StartScreenResults.vue'
import type { StartScreenTarget } from './search/startScreenResults'
import { groupStartScreenResults } from './search/startScreenResults'
import type { RecentRow } from './search/useRecentWorkflows'

function template(name: string, title: string): TemplateInfo {
  return {
    name,
    title,
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    sourceModule: 'default'
  }
}

const streetNight: RecentRow = {
  key: 'workflows/street-night.json',
  name: 'street-night',
  path: 'workflows/street-night.json',
  editedAt: Date.now(),
  open: true,
  unsaved: true,
  workflow: {} as RecentRow['workflow']
}

function renderResults(activeTarget: StartScreenTarget | null = null) {
  const results = groupStartScreenResults({
    recent: [streetNight],
    templates: [template('flux_street', 'Street photo')],
    canAskAgent: true
  })
  const view = render(StartScreenResults, {
    props: {
      query: 'street',
      results,
      activeTarget,
      canAskAgent: true
    },
    global: { plugins: [i18n] }
  })
  return view
}

describe('StartScreenResults', () => {
  it('groups the rows under Recent and Templates, with the agent last', () => {
    renderResults()

    expect(screen.getByRole('heading', { name: 'Recent' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Templates' })).toBeVisible()
    expect(screen.getByTestId('new-tab-start-ask-agent-row')).toHaveTextContent(
      'Ask the agent “street”'
    )
  })

  it('marks a workflow open in another tab as Open', () => {
    renderResults()

    expect(
      screen.getByTestId('new-tab-start-recent-street-night')
    ).toHaveTextContent('Open')
  })

  it('shows the Enter badge on the highlighted row only', () => {
    renderResults({
      kind: 'template',
      template: template('flux_street', 'Street photo')
    })

    expect(screen.getAllByTestId('new-tab-start-enter-badge')).toHaveLength(1)
    expect(
      within(
        screen.getByTestId('new-tab-start-template-flux_street')
      ).getByTestId('new-tab-start-enter-badge')
    ).toBeVisible()
  })

  it('picks the row that is clicked and highlights the row under the pointer', async () => {
    const { emitted } = renderResults()
    const agentRow = screen.getByTestId('new-tab-start-ask-agent-row')

    await userEvent.hover(agentRow)
    await userEvent.click(agentRow)

    expect(emitted('highlight')).toContainEqual([{ kind: 'agent' }])
    expect(emitted('pick')).toEqual([[{ kind: 'agent' }]])
  })
})
