import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import MediaAssetSelectionBar from '@/platform/assets/components/MediaAssetSelectionBar.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderBar(
  props: {
    count: number
    showDelete?: boolean
    showExportHistory?: boolean
  } = { count: 2 },
) {
  return render(MediaAssetSelectionBar, {
    props,
    global: { plugins: [i18n] },
  })
}

const buttonNames = () =>
  screen
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'))

async function openExportMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'More options' }))
  return screen.findByRole('menuitem', { name: 'Export history' })
}

describe('MediaAssetSelectionBar', () => {
  it('renders the selected count label', () => {
    renderBar({ count: 3 })
    expect(screen.getByText('3 selected')).toBeInTheDocument()
  })

  it('emits deselect when the close button is clicked', async () => {
    const { emitted } = renderBar({ count: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect(emitted().deselect).toHaveLength(1)
  })

  it('emits download when the download button is clicked', async () => {
    const { emitted } = renderBar({ count: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(emitted().download).toHaveLength(1)
  })

  it('emits delete when the delete button is clicked', async () => {
    const { emitted } = renderBar({ count: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(emitted().delete).toHaveLength(1)
  })

  it('offers no menu and no limit unless history export is turned on', () => {
    renderBar({ count: 51 })

    expect(buttonNames()).toEqual(['Deselect all', 'Download', 'Delete'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('has the focus back on the menu button by the time the export opens', async () => {
    const focused: (string | null | undefined)[] = []
    render(MediaAssetSelectionBar, {
      props: {
        count: 1,
        showExportHistory: true,
        onExportHistory: () =>
          focused.push(document.activeElement?.getAttribute('aria-label')),
      },
      global: { plugins: [i18n] },
    })

    await userEvent.click(await openExportMenu())

    expect(focused).toEqual(['More options'])
  })

  it('keeps Export history in a menu to the left of Download', async () => {
    const { emitted } = renderBar({ count: 50, showExportHistory: true })
    expect(buttonNames()).toEqual([
      'Deselect all',
      'More options',
      'Download',
      'Delete',
    ])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    const item = await openExportMenu()
    expect(item).not.toHaveAttribute('aria-disabled')
    expect(item).not.toHaveAccessibleDescription()
    await userEvent.click(item)

    expect(emitted().exportHistory).toHaveLength(1)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it.for([
    { count: 51, extra: '1 file' },
    { count: 53, extra: '3 files' },
  ])(
    'asks to unselect $extra before an export of $count',
    async ({ count, extra }) => {
      const { emitted, rerender } = renderBar({
        count,
        showExportHistory: true,
      })
      const limit = `You can export the history of up to 50 files at a time. Unselect ${extra} to continue.`
      expect(screen.getByRole('alert')).toHaveTextContent(limit)

      const item = await openExportMenu()
      expect(screen.getByRole('menu')).toHaveAccessibleDescription(limit)
      expect(item).toHaveAccessibleDescription(limit)
      expect(item).toHaveAttribute('aria-disabled', 'true')

      await userEvent.keyboard('{ArrowDown}')
      expect(item).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await userEvent.click(item)
      expect(emitted().exportHistory).toBeUndefined()

      await rerender({ count: 50 })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await userEvent.click(item)
      expect(emitted().exportHistory).toHaveLength(1)
    },
  )

  it('hides the delete button when showDelete is false', () => {
    renderBar({ count: 2, showDelete: false })
    expect(
      screen.queryByRole('button', { name: 'Delete' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })
})
