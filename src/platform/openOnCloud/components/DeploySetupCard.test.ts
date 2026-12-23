import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import type { useExternalLink } from '@/composables/useExternalLink'
import enMessages from '@/locales/en/main.json'
import type { useRunOnCloudHandoff } from '@/platform/openOnCloud/useRunOnCloudHandoff'
import { handOverWorkflowOnClick } from '@/platform/workspace/platformWorkflowHandoff'

import DeploySetupCard from './DeploySetupCard.vue'

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyPlatformBaseUrl: () => 'https://platform.comfy.org',
}))

vi.mock(import('@/composables/useExternalLink'), () => ({
  useExternalLink: () =>
    fromPartial<ReturnType<typeof useExternalLink>>({
      buildDocsUrl: (path: string) => `https://docs.comfy.org${path}`,
    }),
}))

const handoff = vi.hoisted(() => ({
  needsSave: vi.fn(() => false),
  saveActiveWorkflow: vi.fn(async () => true),
}))

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/workspace/platformWorkflowHandoff'), () => ({
  handOverWorkflowOnClick: vi.fn(),
}))
vi.mock(import('@/platform/openOnCloud/useRunOnCloudHandoff'), () => ({
  useRunOnCloudHandoff: () =>
    fromPartial<ReturnType<typeof useRunOnCloudHandoff>>(handoff),
}))

function renderCard(
  props: ComponentProps<typeof DeploySetupCard> = {},
  errorHandler?: () => void,
) {
  return render(DeploySetupCard, {
    props,
    global: {
      config: { errorHandler },
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
      stubs: { DeploySetupAgentMenu: true },
    },
  })
}

async function clickPlatformDuringSave() {
  let finishSave!: () => void
  const saving = new Promise<boolean>((resolve) => {
    finishSave = () => resolve(true)
  })
  handoff.needsSave.mockReturnValue(true)
  handoff.saveActiveWorkflow.mockReturnValue(saving)
  const tab = fromPartial<Window>({
    opener: window,
    document: document.implementation.createHTMLDocument(),
  })
  const open = vi.spyOn(window, 'open').mockReturnValue(tab)
  const view = renderCard()
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await user.click(screen.getByRole('link', { name: 'Deploy on Platform' }))
  expect(handoff.saveActiveWorkflow).toHaveBeenCalledOnce()
  return { view, open, saving, finishSave }
}

describe('DeploySetupCard', () => {
  it('closes without saving once the open workflow is handed to the build wizard', async () => {
    vi.mocked(handOverWorkflowOnClick).mockImplementation((event) => {
      event.preventDefault()
      return true
    })
    handoff.needsSave.mockReturnValue(true)
    const open = vi.spyOn(window, 'open')
    const view = renderCard()
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await user.click(screen.getByRole('link', { name: 'Deploy on Platform' }))

    const [[{ correlation_id: clickedId }]] = vi.mocked(
      useTelemetry()!.trackUiButtonClicked,
    ).mock.calls
    expect(handOverWorkflowOnClick).toHaveBeenCalledExactlyOnceWith(
      expect.any(MouseEvent),
      'deploy-setup-card',
      clickedId,
    )
    expect(handoff.saveActiveWorkflow).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(view.emitted('done')).toHaveLength(1)
  })

  it('opens Platform once the pending save finishes while the dialog is open', async () => {
    const { view, open, saving, finishSave } = await clickPlatformDuringSave()

    finishSave()
    await saving

    expect(open).toHaveBeenCalledExactlyOnceWith('', '_blank')
    expect(view.emitted('done')).toHaveLength(1)
  })

  it('opens no Platform tab when the dialog closes during the save', async () => {
    const { view, open, saving, finishSave } = await clickPlatformDuringSave()

    view.unmount()
    finishSave()
    await saving

    expect(open).not.toHaveBeenCalled()
  })

  it("ignores another click while the save runs and opens the tab with the first click's hand-off id", async () => {
    const { open, saving, finishSave } = await clickPlatformDuringSave()
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })
    const [[{ correlation_id: clickedId }]] = vi.mocked(
      useTelemetry()!.trackUiButtonClicked,
    ).mock.calls

    await userEvent.setup({ pointerEventsCheck: 0 }).click(link)
    finishSave()
    await saving

    expect(handoff.saveActiveWorkflow).toHaveBeenCalledOnce()
    expect(useTelemetry()?.trackUiButtonClicked).toHaveBeenCalledOnce()
    const tab = open.mock.results[0].value as Window
    const opened = within(tab.document.body).getByRole('link', {
      hidden: true,
    })
    expect(
      new URL(opened.getAttribute('href')!).searchParams.get('correlation_id'),
    ).toBe(clickedId)
  })

  it('gives the next click a new hand-off id when the save fails', async () => {
    handoff.needsSave.mockReturnValue(true)
    handoff.saveActiveWorkflow.mockResolvedValue(false)
    renderCard()
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })
    const firstId = new URL(link.getAttribute('href')!).searchParams.get(
      'correlation_id',
    )

    await userEvent.setup({ pointerEventsCheck: 0 }).click(link)

    await vi.waitFor(() =>
      expect(
        new URL(link.getAttribute('href')!).searchParams.get('correlation_id'),
      ).not.toBe(firstId),
    )
  })

  it('gives the next click a new hand-off id when the save throws', async () => {
    handoff.needsSave.mockReturnValue(true)
    handoff.saveActiveWorkflow.mockRejectedValue(new Error('save failed'))
    const reported = vi.fn()
    renderCard({}, reported)
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })
    const firstId = new URL(link.getAttribute('href')!).searchParams.get(
      'correlation_id',
    )

    await userEvent.setup({ pointerEventsCheck: 0 }).click(link)

    await vi.waitFor(() =>
      expect(
        new URL(link.getAttribute('href')!).searchParams.get('correlation_id'),
      ).not.toBe(firstId),
    )
    expect(reported).toHaveBeenCalledOnce()
  })

  it('links to the Deploy page on the platform, set for custom nodes on Comfy Cloud, in a new tab that sends no referrer, for when the workflow cannot be handed over', () => {
    renderCard()

    const link = screen.getByRole('link', { name: 'Deploy on Platform' })

    expect(link.getAttribute('href')).toMatch(
      /^https:\/\/platform\.comfy\.org\/profile\/deploy\?onboarding=custom_comfy_cloud&utm_source=comfyui&utm_medium=app&utm_content=deploy-setup-card&correlation_id=[\w-]+$/,
    )
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('reports the click with the hand-off id its link carries, and gives the next click a new one', async () => {
    renderCard()
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })
    const firstId = new URL(link.getAttribute('href')!).searchParams.get(
      'correlation_id',
    )
    link.addEventListener('click', (event) => event.preventDefault())

    await userEvent.setup().click(link)

    expect(
      useTelemetry()?.trackUiButtonClicked,
    ).toHaveBeenCalledExactlyOnceWith({
      button_id: 'run_on_cloud_platform_clicked',
      element_group: 'run_on_cloud',
      correlation_id: firstId,
    })
    await vi.waitFor(() =>
      expect(
        new URL(link.getAttribute('href')!).searchParams.get('correlation_id'),
      ).not.toBe(firstId),
    )
  })

  it("uses the dialog's id for the first click, then a new one", async () => {
    const onPlatformClicked = vi.fn()
    renderCard({ initialCorrelationId: 'dialog-id', onPlatformClicked })
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })
    link.addEventListener('click', (event) => event.preventDefault())

    expect(
      new URL(link.getAttribute('href')!).searchParams.get('correlation_id'),
    ).toBe('dialog-id')

    await userEvent.setup().click(link)

    expect(useTelemetry()?.trackUiButtonClicked).toHaveBeenCalledWith(
      expect.objectContaining({ correlation_id: 'dialog-id' }),
    )
    expect(onPlatformClicked).toHaveBeenCalledOnce()
    await vi.waitFor(() =>
      expect(
        new URL(link.getAttribute('href')!).searchParams.get('correlation_id'),
      ).not.toBe('dialog-id'),
    )
  })

  it("reports a blocked Platform tab with the click's hand-off id", async () => {
    handoff.needsSave.mockReturnValue(true)
    handoff.saveActiveWorkflow.mockResolvedValue(true)
    vi.spyOn(window, 'open').mockReturnValue(null)
    renderCard()
    const link = screen.getByRole('link', { name: 'Deploy on Platform' })
    const id = new URL(link.getAttribute('href')!).searchParams.get(
      'correlation_id',
    )

    await userEvent.setup({ pointerEventsCheck: 0 }).click(link)

    await vi.waitFor(() =>
      expect(
        useTelemetry()?.trackRunOnCloudEvent,
      ).toHaveBeenCalledExactlyOnceWith({
        name: 'app:run_on_cloud_platform_tab_blocked',
        properties: { correlation_id: id },
      }),
    )
  })

  it('shows the poster with a play control before its video plays', () => {
    renderCard({
      videoSources: [
        { src: 'https://example.test/a.webm', type: 'video/webm' },
      ],
      posterSrc: 'https://example.test/a.jpg',
    })

    expect(screen.getByAltText('')).toHaveAttribute(
      'src',
      'https://example.test/a.jpg',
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
          others: 'comfyui_ultimatesdupscale',
        },
      ],
      videoSources: [
        { src: 'https://example.test/a.webm', type: 'video/webm' },
      ],
    })

    expect(
      screen.getByRole('heading', {
        name: 'Deploy a Build to run this on Comfy Cloud',
      }),
    ).toBeVisible()
    expect(screen.getByTestId('deploy-setup-missing')).toHaveTextContent(
      '2 missing node packs',
    )
    expect(screen.getByText('rgthree-comfy')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
  })
})
