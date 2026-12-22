import type { LogoInfo } from '@comfyorg/api-client/templateTypes'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import LogoOverlay from '@/platform/workflow/templates/components/thumbnails/LogoOverlay.vue'

type LogoOverlayProps = ComponentProps<typeof LogoOverlay>

describe('LogoOverlay', () => {
  function mockGetLogoUrl(provider: string) {
    return `/logos/${provider}.png`
  }

  function renderOverlay(
    logos: LogoInfo[],
    props: Partial<LogoOverlayProps> = {},
  ) {
    return render(LogoOverlay, {
      props: { logos, getLogoUrl: mockGetLogoUrl, ...props },
    })
  }

  it('renders nothing when logos array is empty', () => {
    renderOverlay([])
    expect(screen.queryAllByTestId('logo-badge')).toHaveLength(0)
  })

  it('renders one badge per provider', () => {
    renderOverlay([{ provider: ['Google', 'OpenAI'] }])
    expect(screen.getAllByTestId('logo-badge')).toHaveLength(2)
  })

  it('renders a monochrome comfy icon when the provider has one', () => {
    renderOverlay([{ provider: 'Google' }])
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument()
    expect(screen.getByTestId('logo-icon')).toHaveClass(
      'icon-mask-[comfy--gemini]',
    )
  })

  it('falls back to the raster logo when no comfy icon exists', () => {
    renderOverlay([{ provider: 'Unknown Brand' }])
    expect(
      screen.getByRole('button', { name: 'Unknown Brand' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('logo-img')).toHaveAttribute(
      'src',
      '/logos/Unknown Brand.png',
    )
  })

  it('renders an icon-backed provider that has no logo url', () => {
    render(LogoOverlay, {
      props: { logos: [{ provider: 'Google' }], getLogoUrl: () => '' },
    })
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument()
    expect(screen.getByTestId('logo-icon')).toHaveClass(
      'icon-mask-[comfy--gemini]',
    )
  })

  it('filters out providers with no logo url and no icon', () => {
    render(LogoOverlay, {
      props: {
        logos: [{ provider: ['Google', 'Nothing'] }],
        getLogoUrl: (provider: string) =>
          provider === 'Google' ? '/logos/Google.png' : '',
      },
    })
    expect(screen.getAllByTestId('logo-badge')).toHaveLength(1)
  })

  it('collapses providers beyond the visible limit into a +N chip', () => {
    renderOverlay([
      {
        provider: [
          'Google',
          'OpenAI',
          'Kling',
          'Luma',
          'Runway',
          'Veo',
          'Vidu',
        ],
      },
    ])

    expect(screen.getAllByTestId('logo-badge')).toHaveLength(5)
    expect(screen.getByText('+2')).toBeInTheDocument()
  })

  it('shows no +N chip when every provider fits', () => {
    renderOverlay([{ provider: ['Google', 'OpenAI'] }])
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
  })

  it('discloses the hidden providers when the +N chip is activated', async () => {
    const user = userEvent.setup()
    renderOverlay(
      [
        {
          provider: [
            'Google',
            'OpenAI',
            'Kling',
            'Luma',
            'Runway',
            'Veo',
            'Vidu',
          ],
        },
      ],
      {},
    )

    const extras = screen.getByTestId('logo-extra')
    const extraLabel = extras.getAttribute('aria-label') ?? ''
    expect(extraLabel).toMatch(/,/)

    await user.pointer({ keys: '[TouchA]', target: extras })
    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      extraLabel,
    )
  })

  it('keeps the pill visible when its only image fails but an icon remains', async () => {
    renderOverlay([{ provider: ['Google', 'Unknown Brand'] }])

    await fireEvent.error(screen.getByTestId('logo-img'))

    expect(screen.getByRole('button', { name: 'Google' })).toBeVisible()
  })

  it('keeps remaining providers when one raster logo fails to load', async () => {
    renderOverlay([{ provider: ['Unknown One', 'Unknown Two'] }])
    const images = screen.getAllByTestId('logo-img')
    expect(images).toHaveLength(2)

    await fireEvent.error(images[0])

    expect(screen.getAllByTestId('logo-badge')).toHaveLength(2)
  })
})
