import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import ProjectItemNotFoundDialogContent from '@/platform/workspace/projects/ProjectItemNotFoundDialogContent.vue'
import { PROJECT_ITEM_NOT_FOUND_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useDialogStore } from '@/stores/dialogStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

describe('ProjectItemNotFoundDialogContent', () => {
  it('renders the not-found copy and closes the dialog on Close', async () => {
    const user = userEvent.setup()
    const closeDialog = vi
      .spyOn(useDialogStore(), 'closeDialog')
      .mockImplementation(() => {})

    render(ProjectItemNotFoundDialogContent, {
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('projects.notFound.itemTitle')).toBeVisible()
    expect(screen.getByText('projects.notFound.itemMessage')).toBeVisible()

    const closeButtons = screen.getAllByRole('button', { name: 'g.close' })
    await user.click(closeButtons[closeButtons.length - 1])

    expect(closeDialog).toHaveBeenCalledWith({
      key: PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
    })
  })
})
