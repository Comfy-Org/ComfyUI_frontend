import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { i18n } from '@/i18n'

import StartScreenResults from './StartScreenResults.vue'
import type { StartScreenTarget } from './search/startScreenResults'
import { groupStartScreenResults } from './search/startScreenResults'
import type { RecentRow } from './search/useRecentWorkflows'

function template(
  name: string,
  title: string,
  mediaType = 'image'
): TemplateInfo {
  return {
    name,
    title,
    description: '',
    mediaType,
    mediaSubtype: mediaType === 'audio' ? 'mp3' : 'webp',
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

    expect(screen.getByRole('group', { name: 'Recent' })).toBeVisible()
    expect(screen.getByRole('group', { name: 'Templates' })).toBeVisible()
    expect(screen.getByTestId('new-tab-start-ask-agent-row')).toHaveTextContent(
      'Ask the agent “street”'
    )
  })

  it('is a listbox whose rows are options, the highlighted one selected', () => {
    renderResults({
      kind: 'template',
      template: template('flux_street', 'Street photo')
    })

    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options).toHaveLength(3)
    expect(
      options.map((option) => option.getAttribute('aria-selected'))
    ).toEqual(['false', 'true', 'false'])
  })

  it('shows an audio template on the default template image, not its audio file', () => {
    render(StartScreenResults, {
      props: {
        query: 'ace',
        results: groupStartScreenResults({
          recent: [],
          templates: [template('ace_step', 'ACE-Step', 'audio')],
          canAskAgent: false
        }),
        activeTarget: null
      },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByTestId('new-tab-start-audio-thumbnail')
    ).toBeInTheDocument()
    expect(screen.queryByRole('presentation')).toBeNull()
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

  it('does not move the highlight for a pointer that rests over a row', () => {
    const { emitted } = renderResults()

    screen
      .getByTestId('new-tab-start-ask-agent-row')
      .dispatchEvent(new MouseEvent('mouseenter'))

    expect(emitted('highlight')).toBeUndefined()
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
