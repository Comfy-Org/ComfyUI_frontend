import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import AssetDetailsZoomMenu from '@/platform/assets/components/details/AssetDetailsZoomMenu.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      assetDetails: { fit: 'Fit', zoom: 'Zoom', zoomLevel: 'Zoom: {level}' },
    },
  },
})

async function openMenu(scale: number | null) {
  render(AssetDetailsZoomMenu, {
    props: { scale },
    global: { plugins: [i18n] },
  })
  await userEvent.click(screen.getByTestId('asset-details-zoom'))
}

describe('AssetDetailsZoomMenu', () => {
  it('checks Fit while the image fits the view', async () => {
    await openMenu(null)

    expect(screen.getByRole('menuitemradio', { name: 'Fit' })).toBeChecked()
  })

  it('checks the level the button shows when the zoom is a hair off it', async () => {
    await openMenu(0.9999999)

    expect(screen.getByRole('menuitemradio', { name: '100%' })).toBeChecked()
  })

  it('checks no level in between two of them', async () => {
    await openMenu(1.37)

    expect(screen.queryByRole('menuitemradio', { checked: true })).toBeNull()
  })
})
