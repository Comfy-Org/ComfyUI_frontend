import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import type { PackStatusType } from '@/platform/customNodes/manager/utils/packStatusPresentation'

import PackStatusMessage from './PackStatusMessage.vue'

function renderStatus(
  statusType: PackStatusType,
  opts: { hasCompatibilityIssues?: boolean; importFailed?: boolean } = {}
) {
  return render(PackStatusMessage, {
    props: {
      statusType,
      hasCompatibilityIssues: opts.hasCompatibilityIssues,
      hasImportFailed: opts.importFailed
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
    }
  })
}

describe('PackStatusMessage', () => {
  it('renders flagged and banned differently', async () => {
    const { rerender } = renderStatus('NodeVersionStatusFlagged')

    expect(screen.getByRole('alert')).toHaveTextContent('Flagged')
    expect(screen.getByRole('alert')).toHaveClass('bg-warning/15')

    await rerender({ statusType: 'NodeVersionStatusBanned' })

    expect(screen.getByRole('alert')).toHaveTextContent('Banned')
    expect(screen.getByRole('alert')).toHaveClass('bg-destructive/10')
  })

  it('shows "banned" rather than "conflicting" for a banned pack with issues', () => {
    renderStatus('NodeStatusBanned', {
      hasCompatibilityIssues: true
    })
    const alert = screen.getByRole('alert')

    expect(alert).toHaveTextContent('Banned')
    expect(alert).not.toHaveTextContent('Conflicting')
  })

  it('still shows "conflicting" for a non-security status with issues', () => {
    renderStatus('NodeVersionStatusActive', {
      hasCompatibilityIssues: true
    })
    const alert = screen.getByRole('alert')

    expect(alert).toHaveTextContent('Conflicting')
    expect(alert).toHaveClass('bg-destructive/10')
  })

  it('lets an import failure outrank every status', () => {
    renderStatus('NodeVersionStatusBanned', {
      importFailed: true
    })
    const alert = screen.getByRole('alert')

    expect(alert).toHaveClass('bg-destructive/10')
    expect(alert).not.toHaveTextContent('Banned')
  })

  it('puts a passed class on the root that holds the badge and the check', () => {
    render(PackStatusMessage, {
      props: { statusType: 'NodeVersionStatusActive', isVersionVerified: true },
      attrs: { class: 'mt-2', 'data-testid': 'pack-status' },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
      }
    })
    const root = screen.getByTestId('pack-status')

    expect(root).toHaveClass('mt-2')
    expect(within(root).getByRole('alert')).toHaveTextContent('Active')
    expect(
      within(root).getByRole('img', { name: en.manager.status.verified })
    ).toBeVisible()
  })
})
