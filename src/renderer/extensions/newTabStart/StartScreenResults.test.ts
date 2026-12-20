import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { i18n } from '@/i18n'

import StartScreenResults from './StartScreenResults.vue'
import type { RecentRow } from './search/recentWorkflows'
import type { StartScreenTarget } from './search/startScreenResults'
import { groupStartScreenResults } from './search/startScreenResults'

const template = (
  name: string,
  title: string,
  mediaType = 'image',
): TemplateInfo => ({
  name,
  title,
  description: '',
  mediaType,
  mediaSubtype: mediaType === 'audio' ? 'mp3' : 'webp',
  sourceModule: 'default',
})

const streetNight: RecentRow = {
  key: 'workflows/street-night.json',
  name: 'street-night',
  path: 'workflows/street-night.json',
  editedAt: Date.now(),
  open: true,
  unsaved: true,
  workflow: {} as RecentRow['workflow'],
}

const fluxStreet = template('flux_street', 'Street photo')

function renderResults(
  activeTarget: StartScreenTarget | null = null,
  overrides?: {
    query?: string
    recent?: RecentRow[]
    templates?: TemplateInfo[]
    canAskAgent?: boolean
  },
) {
  const canAskAgent = overrides?.canAskAgent ?? true
  return render(StartScreenResults, {
    props: {
      query: overrides?.query ?? 'street',
      results: groupStartScreenResults({
        recent: overrides?.recent ?? [streetNight],
        templates: overrides?.templates ?? [fluxStreet],
        canAskAgent,
      }),
      activeTarget,
      canAskAgent,
    },
    global: { plugins: [i18n] },
  })
}

describe('StartScreenResults', () => {
  it('renders Recent and Templates groups, Open tag, listbox options, Enter badge, and agent row', () => {
    renderResults({ kind: 'template', template: fluxStreet })

    expect(screen.getByRole('group', { name: 'Recent' })).toBeVisible()
    expect(screen.getByRole('group', { name: 'Templates' })).toBeVisible()
    expect(
      screen.getByTestId('new-tab-start-recent-street-night'),
    ).toHaveTextContent('Open')
    expect(screen.getByTestId('new-tab-start-ask-agent-row')).toHaveTextContent(
      'Ask the agent “street”',
    )

    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(
      options.map((option) => option.getAttribute('aria-selected')),
    ).toEqual(['false', 'true', 'false'])
    expect(screen.getAllByTestId('new-tab-start-enter-badge')).toHaveLength(1)
    expect(
      within(
        screen.getByTestId('new-tab-start-template-flux_street'),
      ).getByTestId('new-tab-start-enter-badge'),
    ).toBeVisible()
  })

  it('shows an audio template on the default template image, not its audio file', () => {
    renderResults(null, {
      query: 'ace',
      recent: [],
      templates: [template('ace_step', 'ACE-Step', 'audio')],
      canAskAgent: false,
    })

    expect(
      screen.getByTestId('new-tab-start-audio-thumbnail'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('presentation')).toBeNull()
  })

  it('highlights on pointer move, ignores resting mouseenter, and picks on click', async () => {
    const { emitted } = renderResults()
    const agentRow = screen.getByTestId('new-tab-start-ask-agent-row')

    agentRow.dispatchEvent(new MouseEvent('mouseenter'))
    expect(emitted('highlight')).toBeUndefined()

    await userEvent.hover(agentRow)
    await userEvent.click(agentRow)

    expect(emitted('highlight')).toContainEqual([{ kind: 'agent' }])
    expect(emitted('pick')).toEqual([[{ kind: 'agent' }]])
  })
})
