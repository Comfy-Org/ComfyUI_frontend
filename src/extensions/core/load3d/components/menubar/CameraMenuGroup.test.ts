import type { CameraConfig } from '@comfyorg/viewport3d/load3d/interfaces'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import CameraMenuGroup from '@/extensions/core/load3d/components/menubar/CameraMenuGroup.vue'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function makeConfig(
  overrides: Partial<Pick<CameraConfig, 'cameraType' | 'fov'>> = {},
): CameraConfig {
  return { cameraType: 'perspective', fov: 75, ...overrides }
}

function renderGroup(config = makeConfig(), compact = false) {
  const result = render(CameraMenuGroup, {
    props: { config, compact },
    global: { plugins: [i18n] },
  })
  return { ...result, user: userEvent.setup(), config }
}

describe('CameraMenuGroup', () => {
  it('switches the projection type', async () => {
    const { user, config } = renderGroup()

    await user.click(screen.getByRole('button', { name: 'Perspective' }))

    expect(config.cameraType).toBe('orthographic')
  })

  it('offers the FOV control only for a perspective camera', () => {
    renderGroup(makeConfig({ cameraType: 'orthographic' }))

    expect(
      screen.queryByRole('button', { name: 'FOV' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Orthographic' }),
    ).toBeInTheDocument()
  })

  it('hides the up toggle when the camera has no custom up', () => {
    renderGroup()

    expect(
      screen.queryByRole('button', { name: /custom up|natural up/i }),
    ).not.toBeInTheDocument()
  })

  it('toggles between the custom and natural up', async () => {
    const config: CameraConfig = {
      ...makeConfig(),
      hasCustomUp: true,
      useCustomUp: true,
    }
    const { user } = renderGroup(config)

    await user.click(screen.getByRole('button', { name: 'Custom up' }))
    expect(config.useCustomUp).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Natural up' }))
    expect(config.useCustomUp).toBe(true)
  })

  it.for([
    { useCustomUp: true, label: 'Custom up', tooltip: 'Reset camera up to Y' },
    {
      useCustomUp: false,
      label: 'Natural up',
      tooltip: 'Restore camera up from input',
    },
  ])(
    'names the $label toggle action in its tooltip',
    async ({ useCustomUp, label, tooltip }) => {
      const { user } = renderGroup({
        ...makeConfig(),
        hasCustomUp: true,
        useCustomUp,
      })

      await user.hover(screen.getByRole('button', { name: label }))

      expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltip)
    },
  )

  it('announces the up toggle as an action in compact mode', async () => {
    const config: CameraConfig = {
      ...makeConfig(),
      hasCustomUp: true,
      useCustomUp: true,
    }
    const { user } = renderGroup(config, true)

    await user.click(
      screen.getByRole('button', { name: 'Reset camera up to Y' }),
    )

    expect(config.useCustomUp).toBe(false)
    expect(
      screen.getByRole('button', { name: 'Restore camera up from input' }),
    ).toBeInTheDocument()
  })
})
