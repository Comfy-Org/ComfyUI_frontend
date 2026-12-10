import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import type { useExternalLink } from '@/composables/useExternalLink'
import enMessages from '@/locales/en/main.json'
import { handOverWorkflowOnClick } from '@/platform/workspace/platformWorkflowHandoff'

import DeploySetupCard from './DeploySetupCard.vue'

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyPlatformBaseUrl: () => 'https://platform.comfy.org'
}))

vi.mock(import('@/composables/useExternalLink'), () => ({
  useExternalLink: () =>
    fromPartial<ReturnType<typeof useExternalLink>>({
      buildDocsUrl: (path: string) => `https://docs.comfy.org${path}`
    })
}))

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/workspace/platformWorkflowHandoff'), () => ({
  handOverWorkflowOnClick: vi.fn((event: MouseEvent) => event.preventDefault())
}))

function renderCard(props: ComponentProps<typeof DeploySetupCard> = {}) {
  return render(DeploySetupCard, {
    props,
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages }
        })
      ],
      stubs: { DeploySetupAgentMenu: true }
    }
  })
}

describe('DeploySetupCard', () => {
  it('hands the open workflow to the build wizard on Platform and closes', async () => {
    const view = renderCard()
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await user.click(screen.getByRole('link', { name: 'Deploy on Platform' }))

    expect(handOverWorkflowOnClick).toHaveBeenCalledExactlyOnceWith(
      expect.any(MouseEvent),
      'deploy-setup-card'
    )
    expect(view.emitted('done')).toHaveLength(1)
  })

  it('leaves a middle click to the link and stays open', async () => {
    const view = renderCard()
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })

    link.dispatchEvent(
      new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    )

    expect(handOverWorkflowOnClick).not.toHaveBeenCalled()
    expect(view.emitted('done')).toBeUndefined()
  })

  it('links to the Deploy page on the platform, set for custom nodes on Comfy Cloud, in a new tab that sends no referrer, for when the workflow cannot be handed over', () => {
    renderCard()

    const link = screen.getByRole('link', { name: 'Deploy on Platform' })

    expect(link).toHaveAttribute(
      'href',
      'https://platform.comfy.org/profile/deploy?onboarding=custom_comfy_cloud&utm_source=comfyui&utm_medium=app&utm_content=deploy-setup-card'
    )
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('shows the poster with a play control before its video plays', () => {
    renderCard({
      videoSources: [
        { src: 'https://example.test/a.webm', type: 'video/webm' }
      ],
      posterSrc: 'https://example.test/a.jpg'
    })

    expect(screen.getByAltText('')).toHaveAttribute(
      'src',
      'https://example.test/a.jpg'
    )
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('names what Cloud is missing under the title in place of the video', () => {
    renderCard({
      title: 'Deploy a Build to run this on Comfy Cloud',
      missing: [
        {
          label: '2 missing node packs',
          name: 'rgthree-comfy',
          more: '+1 more',
          others: 'comfyui_ultimatesdupscale'
        }
      ],
      videoSources: [{ src: 'https://example.test/a.webm', type: 'video/webm' }]
    })

    expect(
      screen.getByRole('heading', {
        name: 'Deploy a Build to run this on Comfy Cloud'
      })
    ).toBeVisible()
    expect(screen.getByTestId('deploy-setup-missing')).toHaveTextContent(
      '2 missing node packs'
    )
    expect(screen.getByText('rgthree-comfy')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
  })
})
