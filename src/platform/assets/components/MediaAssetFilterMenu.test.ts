import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import MediaAssetFilterBar from '@/platform/assets/components/MediaAssetFilterBar.vue'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

interface FilterState {
  mediaTypeFilters?: string[]
  dateFilter?: string
}

function renderMenu({
  mediaTypeFilters = [],
  dateFilter = '',
}: FilterState = {}) {
  const onMediaTypeUpdate = vi.fn()
  const onDateUpdate = vi.fn()
  const TestHost = defineComponent({
    components: { MediaAssetFilterBar },
    setup: () => ({
      dateFilter,
      mediaTypeFilters,
      onDateUpdate,
      onMediaTypeUpdate,
    }),
    template: `
      <MediaAssetFilterBar
        search-query=""
        sort-by="newest"
        view-mode="grid"
        show-filters
        :media-type-filters="mediaTypeFilters"
        :date-filter="dateFilter"
        @update:media-type-filters="onMediaTypeUpdate"
        @update:date-filter="onDateUpdate"
      />
    `,
  })

  const utils = render(TestHost, {
    global: { plugins: [i18n] },
  })
  return {
    ...utils,
    onDateUpdate,
    onMediaTypeUpdate,
    user: userEvent.setup(),
  }
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Filter by' }))
}

async function openMediaTypeMenu(user: ReturnType<typeof userEvent.setup>) {
  await openMenu(user)
  await user.click(screen.getByRole('menuitem', { name: /Media type/ }))
}

async function openDateMenu(user: ReturnType<typeof userEvent.setup>) {
  await openMenu(user)
  await user.click(screen.getByRole('menuitem', { name: /^Date$/ }))
}

const mediaTypeLabels = ['Image', 'Video', 'Audio', '3D', 'Text']
const dateLabels = [
  'All time',
  'Today',
  'Past 7 days',
  'Past 30 days',
  'This year',
]

describe('MediaAssetFilterMenu', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('focuses the filter search when the menu opens', async () => {
    const { user } = renderMenu()
    await openMenu(user)

    const searchInput = screen.getByRole('textbox', { name: 'Filter by' })
    expect(searchInput).toHaveAttribute('placeholder', 'Filter by...')
    expect(searchInput).toHaveFocus()
  })

  it('finds and toggles a media type without closing the menu', async () => {
    const { onMediaTypeUpdate, user } = renderMenu()
    await openMenu(user)

    await user.type(screen.getByRole('textbox', { name: 'Filter by' }), 'VIDEO')

    expect(screen.queryByRole('menuitem', { name: /Media type/ })).toBeNull()
    const videoResult = screen.getByRole('menuitemcheckbox', {
      name: 'Video',
    })
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Image' })).toBeNull()

    await user.click(videoResult)

    expect(onMediaTypeUpdate).toHaveBeenCalledWith(['video'])
    expect(screen.getByRole('menu', { name: 'Filter by' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Filter by' })).toBeVisible()
  })

  it('finds and selects date options without closing the menu', async () => {
    const { onDateUpdate, user } = renderMenu()
    await openMenu(user)

    await user.type(screen.getByRole('textbox', { name: 'Filter by' }), 'past')

    expect(
      screen.getByRole('menuitemradio', { name: 'Past 7 days' }),
    ).toBeVisible()
    expect(
      screen.getByRole('menuitemradio', { name: 'Past 30 days' }),
    ).toBeVisible()

    await user.click(screen.getByRole('menuitemradio', { name: 'Past 7 days' }))

    expect(onDateUpdate).toHaveBeenCalledWith('week')
    expect(screen.getByRole('menu', { name: 'Filter by' })).toBeVisible()
  })

  it('keeps the selected date active and clears it with All time', async () => {
    const { onDateUpdate, user } = renderMenu({ dateFilter: 'week' })
    await openMenu(user)

    const searchInput = screen.getByRole('textbox', { name: 'Filter by' })
    await user.type(searchInput, 'past')

    const pastWeek = screen.getByRole('menuitemradio', {
      name: 'Past 7 days',
    })
    expect(pastWeek).toHaveAttribute('aria-checked', 'true')

    await user.click(pastWeek)
    expect(onDateUpdate).not.toHaveBeenCalled()

    await user.clear(searchInput)
    await user.type(searchInput, 'all')
    await user.click(screen.getByRole('menuitemradio', { name: 'All time' }))

    expect(onDateUpdate).toHaveBeenLastCalledWith('')
  })

  it('navigates matching options and toggles the focused result', async () => {
    const { onDateUpdate, user } = renderMenu()
    await openMenu(user)

    const searchInput = screen.getByRole('textbox', { name: 'Filter by' })
    await user.type(searchInput, 'past')

    const pastWeek = screen.getByRole('menuitemradio', {
      name: 'Past 7 days',
    })
    const pastMonth = screen.getByRole('menuitemradio', {
      name: 'Past 30 days',
    })

    await user.keyboard('{ArrowDown}')
    expect(pastWeek).toHaveFocus()

    await user.keyboard('{ArrowDown}')
    expect(pastMonth).toHaveFocus()

    await user.keyboard('{ArrowUp}')
    expect(pastWeek).toHaveFocus()

    await user.keyboard('{Enter}')

    expect(onDateUpdate).toHaveBeenCalledWith('week')
    expect(screen.getByRole('menu', { name: 'Filter by' })).toBeVisible()

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('menu', { name: 'Filter by' })).toBeNull()
  })

  it('loops focus between the search input and matching options', async () => {
    const { user } = renderMenu()
    await openMenu(user)

    const searchInput = screen.getByRole('textbox', { name: 'Filter by' })
    await user.type(searchInput, 'past')

    const pastWeek = screen.getByRole('menuitemradio', {
      name: 'Past 7 days',
    })
    const pastMonth = screen.getByRole('menuitemradio', {
      name: 'Past 30 days',
    })

    await user.keyboard('{ArrowDown}')
    expect(pastWeek).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(pastMonth).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(searchInput).toHaveFocus()

    await user.keyboard('{ArrowUp}')
    expect(pastMonth).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(pastWeek).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(searchInput).toHaveFocus()
  })

  it('loops focus when search has one matching option', async () => {
    const { user } = renderMenu()
    await openMenu(user)

    const searchInput = screen.getByRole('textbox', { name: 'Filter by' })
    await user.type(searchInput, 'video')

    const video = screen.getByRole('menuitemcheckbox', { name: 'Video' })

    await user.keyboard('{ArrowDown}')
    expect(video).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(searchInput).toHaveFocus()

    await user.keyboard('{ArrowUp}')
    expect(video).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(searchInput).toHaveFocus()
  })

  it('divides the media type and date groups when search matches both', async () => {
    const { user } = renderMenu()
    await openMenu(user)
    const searchInput = screen.getByRole('textbox', { name: 'Filter by' })

    await user.type(searchInput, 'e')
    expect(screen.getByText('Media type')).toBeVisible()
    expect(screen.getByText('Date')).toBeVisible()
    expect(screen.getAllByRole('separator')).toHaveLength(2)

    await user.clear(searchInput)
    await user.type(searchInput, 'past')
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('shows an empty state when no filter options match', async () => {
    const { user } = renderMenu()
    await openMenu(user)

    await user.type(
      screen.getByRole('textbox', { name: 'Filter by' }),
      'not-a-filter',
    )

    expect(screen.getByText('No matches')).toBeVisible()
    expect(screen.queryAllByRole('menuitemcheckbox')).toHaveLength(0)
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)
  })

  it('groups media type and date under the Attribute section', async () => {
    const { user } = renderMenu()
    await openMenu(user)

    expect(screen.getByText('Attribute')).toBeVisible()
    expect(screen.getByRole('menuitem', { name: /Media type/ })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: /^Date$/ })).toBeVisible()
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Image' })).toBeNull()
  })

  it('shows every media type in the nested menu', async () => {
    const { user } = renderMenu()
    await openMediaTypeMenu(user)

    for (const label of mediaTypeLabels) {
      expect(
        screen.getByRole('menuitemcheckbox', { name: label }),
      ).toBeVisible()
    }
  })

  it('reflects the selected media types', async () => {
    const { user } = renderMenu({ mediaTypeFilters: ['image', '3d'] })
    await openMediaTypeMenu(user)

    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Image' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      screen.getByRole('menuitemcheckbox', { name: '3D' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Video' }),
    ).toHaveAttribute('aria-checked', 'false')
  })

  it('adds a media type with the keyboard without closing either menu', async () => {
    const { onMediaTypeUpdate, user } = renderMenu({
      mediaTypeFilters: ['image'],
    })
    await openMediaTypeMenu(user)

    screen.getByRole('menuitemcheckbox', { name: 'Video' }).focus()
    await user.keyboard('{Enter}')

    expect(onMediaTypeUpdate).toHaveBeenCalledWith(['image', 'video'])
    expect(screen.getByRole('menu', { name: 'Filter by' })).toBeVisible()
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Video' }),
    ).toBeVisible()
  })

  it('removes an already selected media type', async () => {
    const { onMediaTypeUpdate, user } = renderMenu({
      mediaTypeFilters: ['image', 'audio'],
    })
    await openMediaTypeMenu(user)

    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Audio' }))

    expect(onMediaTypeUpdate).toHaveBeenCalledWith(['image'])
  })

  it('shows every date option in the nested menu', async () => {
    const { user } = renderMenu()
    await openDateMenu(user)

    for (const label of dateLabels) {
      expect(screen.getByRole('menuitemradio', { name: label })).toBeVisible()
    }
  })

  it('reflects the selected date', async () => {
    const { user } = renderMenu({ dateFilter: 'week' })
    await openDateMenu(user)

    expect(
      screen.getByRole('menuitemradio', { name: 'Past 7 days' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      screen.getByRole('menuitemradio', { name: 'Today' }),
    ).toHaveAttribute('aria-checked', 'false')
  })

  it('selects a date with the keyboard without closing the filter dropdown', async () => {
    const { onDateUpdate, user } = renderMenu()
    await openDateMenu(user)

    screen.getByRole('menuitemradio', { name: 'Today' }).focus()
    await user.keyboard('{Enter}')

    expect(onDateUpdate).toHaveBeenCalledWith('today')
    expect(screen.getByRole('menu', { name: 'Filter by' })).toBeVisible()
  })

  it('clears the date with All time', async () => {
    const { onDateUpdate, user } = renderMenu({ dateFilter: 'month' })
    await openDateMenu(user)

    await user.click(screen.getByRole('menuitemradio', { name: 'All time' }))

    expect(onDateUpdate).toHaveBeenCalledWith('')
  })
})
