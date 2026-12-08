import type { PlanProjectChange } from '@comfyorg/ingest-types'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import ProjectChangeNotice from './ProjectChangeNotice.vue'

function renderNotice(change?: PlanProjectChange) {
  return render(ProjectChangeNotice, {
    props: { change },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages }
        })
      ]
    }
  })
}

describe('ProjectChangeNotice', () => {
  it('names the projects that freeze and says nothing is deleted', () => {
    renderNotice({
      freezes_projects: [
        { id: 'p1', name: 'Marketing' },
        { id: 'p2', name: 'Experiments' }
      ],
      over_project_limit: false
    })
    expect(
      screen.getByText('These 2 projects will become read-only:')
    ).toBeInTheDocument()
    expect(screen.getByText('Marketing')).toBeInTheDocument()
    expect(screen.getByText('Experiments')).toBeInTheDocument()
    expect(screen.getByText(/Nothing will be deleted\./)).toBeInTheDocument()
  })

  it('uses the singular for one project', () => {
    renderNotice({
      freezes_projects: [{ id: 'p1', name: 'Marketing' }],
      over_project_limit: false
    })
    expect(
      screen.getByText('This project will become read-only:')
    ).toBeInTheDocument()
  })

  it('says nothing freezes and only new projects are blocked when over the limit', () => {
    renderNotice({ freezes_projects: [], over_project_limit: true })
    expect(
      screen.getByText(
        'All your projects will stay active. Nothing will be frozen or deleted.'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /You won’t be able to create more projects while you’re over the new plan’s limit\./
      )
    ).toBeInTheDocument()
  })

  it.for([
    { case: 'no change sent', change: undefined },
    {
      case: 'a change that affects no projects',
      change: { freezes_projects: [], over_project_limit: false }
    }
  ])('renders nothing for $case', ({ change }) => {
    renderNotice(change)
    expect(screen.queryByTestId('project-change-notice')).toBeNull()
  })
})
