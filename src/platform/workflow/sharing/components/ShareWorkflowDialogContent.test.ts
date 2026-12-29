import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import ShareWorkflowDialogContent from '@/platform/workflow/sharing/components/ShareWorkflowDialogContent.vue'

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@formkit/auto-animate/vue'), () => ({
  vAutoAnimate: {},
}))

const mockShowPublishDialog = vi.hoisted(() => vi.fn())

vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock<unknown>(
  import('@/platform/workflow/sharing/composables/useComfyHubPublishDialog'),
  () => ({
    useComfyHubPublishDialog: () => ({
      show: mockShowPublishDialog,
    }),
  }),
)

vi.mock(import('@/platform/workflow/management/services/workflowService'))

const mockShareServiceData = vi.hoisted(() => ({
  items: [
    {
      id: 'test.png',
      name: 'test.png',
      preview_url: '',
      storage_url: '',
      model: false,
      public: false,
      in_library: false,
    },
    {
      id: 'model.safetensors',
      name: 'model.safetensors',
      preview_url: '',
      storage_url: '',
      model: true,
      public: false,
      in_library: false,
    },
  ],
}))

const mockGetPublishStatus = vi.hoisted(() => vi.fn())
const mockPublishWorkflow = vi.hoisted(() => vi.fn())
const mockGetShareableAssets = vi.hoisted(() => vi.fn())

vi.mock<unknown>(
  import('@/platform/workflow/sharing/services/workflowShareService'),
  () => ({
    useWorkflowShareService: () => ({
      getPublishStatus: mockGetPublishStatus,
      publishWorkflow: mockPublishWorkflow,
      getShareableAssets: mockGetShareableAssets,
    }),
  }),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { close: 'Close', error: 'Error' },
      shareWorkflow: {
        unsavedDescription: 'You must save your workflow before sharing.',
        shareLinkTab: 'Share',
        publishToHubTab: 'Publish',
        workflowNameLabel: 'Workflow name',
        saving: 'Saving...',
        saveButton: 'Save workflow',
        createLinkButton: 'Create link',
        creatingLink: 'Creating link...',
        copyLink: 'Copy link',
        linkCopied: 'Copied',
        checkingAssets: 'Checking assets...',
        shareUrlLabel: 'Share URL',
        successDescription: 'Anyone with this link...',
        hasChangesDescription: 'You have made changes...',
        updateLinkButton: 'Update link',
        updatingLink: 'Updating link...',
        publishedOn: 'Published on {date}',
        mediaLabel: '{count} Media File | {count} Media Files',
        modelsLabel: '{count} Model | {count} Models',
        acknowledgeCheckbox: 'I understand these assets...',
        loadFailed: 'Failed to load publish status',
      },
      comfyHubProfile: {
        introTitle: 'Introducing ComfyHub',
        createProfileButton: 'Create my profile',
        startPublishingButton: 'Start publishing',
      },
    },
  },
})

async function flushPromises() {
  await new Promise((r) => setTimeout(r, 0))
}

describe('ShareWorkflowDialogContent', () => {
  const onClose = vi.fn()

  beforeEach(() => {
    vi.mocked(useFeatureFlags().flags).comfyHubProfileGateEnabled = true
    Object.assign(useWorkflowStore(), {
      activeWorkflow: {
        path: 'workflows/test.json',
        directory: 'workflows',
        filename: 'test.json',
        isTemporary: false,
        isModified: false,
        lastModified: 1000,
      },
    })
    mockGetPublishStatus.mockResolvedValue({
      isPublished: false,
      shareId: null,
      shareUrl: null,
      publishedAt: null,
    })
    mockShareServiceData.items = [
      {
        id: 'test.png',
        name: 'test.png',
        preview_url: '',
        storage_url: '',
        model: false,
        public: false,
        in_library: false,
      },
      {
        id: 'model.safetensors',
        name: 'model.safetensors',
        preview_url: '',
        storage_url: '',
        model: true,
        public: false,
        in_library: false,
      },
    ]
    mockPublishWorkflow.mockResolvedValue({
      ok: true,
      shareId: 'test-123',
      shareUrl: 'https://comfy.org/shared/test-123',
      publishedAt: new Date('2026-01-15'),
    })
    mockGetShareableAssets.mockResolvedValue(mockShareServiceData.items)
  })

  function renderComponent() {
    return render(ShareWorkflowDialogContent, {
      props: { onClose },
      global: {
        plugins: [i18n],
        stubs: {
          ComfyHubPublishIntroPanel: {
            template:
              '<section data-testid="publish-intro"><button data-testid="publish-intro-cta" @click="$props.onCreateProfile()">Start publishing</button></section>',
            props: ['onCreateProfile'],
          },
          'comfy-hub-publish-intro-panel': {
            template:
              '<section data-testid="publish-intro"><button data-testid="publish-intro-cta" @click="$props.onCreateProfile()">Start publishing</button></section>',
            props: ['onCreateProfile'],
          },
        },
      },
    })
  }

  it('renders in unsaved state when workflow is modified', async () => {
    Object.assign(useWorkflowStore(), {
      activeWorkflow: {
        path: 'workflows/test.json',
        directory: 'workflows',
        filename: 'test.json',
        isTemporary: false,
        isModified: true,
        lastModified: 1000,
      },
    })
    const { container } = renderComponent()
    await flushPromises()

    expect(container.textContent).toContain(
      'You must save your workflow before sharing.',
    )
    expect(container.textContent).toContain('Save workflow')
  })

  it('renders share-link and publish tabs when comfy hub upload is enabled', async () => {
    vi.mocked(useFeatureFlags().flags).comfyHubUploadEnabled = true
    const { container } = renderComponent()
    await flushPromises()

    expect(container.textContent).toContain('Share')
    expect(container.textContent).toContain('Publish')
    const publishTabPanel = screen.getByTestId('publish-tab-panel')
    expect(publishTabPanel).not.toBeVisible()
  })

  it('hides the publish tab when comfy hub upload is disabled', async () => {
    const { container } = renderComponent()
    await flushPromises()

    expect(container.textContent).toContain('Share')
    expect(container.textContent).not.toContain('Publish')
    expect(screen.queryByTestId('publish-intro')).not.toBeInTheDocument()
  })

  it('shows publish intro panel in the share dialog', async () => {
    vi.mocked(useFeatureFlags().flags).comfyHubUploadEnabled = true
    renderComponent()
    await flushPromises()

    const publishTab = screen.getByRole('tab', { name: /Publish/ })

    await userEvent.click(publishTab)
    await flushPromises()

    expect(screen.getByTestId('publish-intro')).toBeTruthy()
  })

  it('shows start publishing CTA in the publish intro panel', async () => {
    vi.mocked(useFeatureFlags().flags).comfyHubUploadEnabled = true
    renderComponent()
    await flushPromises()

    const publishTab = screen.getByRole('tab', { name: /Publish/ })

    await userEvent.click(publishTab)
    await flushPromises()

    expect(screen.getByTestId('publish-intro-cta').textContent).toBe(
      'Start publishing',
    )
  })

  it('opens publish dialog from intro cta and closes share dialog', async () => {
    vi.mocked(useFeatureFlags().flags).comfyHubUploadEnabled = true
    renderComponent()
    await flushPromises()

    const publishTab = screen.getByRole('tab', { name: /Publish/ })

    await userEvent.click(publishTab)
    await flushPromises()

    await userEvent.click(screen.getByTestId('publish-intro-cta'))
    await nextTick()

    expect(onClose).toHaveBeenCalledOnce()
    expect(mockShowPublishDialog).toHaveBeenCalledOnce()
  })

  it('disables publish button when acknowledgment is unchecked', async () => {
    renderComponent()
    await flushPromises()

    const publishButton = screen.getByRole('button', {
      name: /Create link/i,
    })

    expect(publishButton).toBeDisabled()
  })

  it('enables publish button when acknowledgment is checked', async () => {
    renderComponent()
    await flushPromises()

    const checkbox = screen.getByRole('checkbox')
    await userEvent.click(checkbox)
    await nextTick()

    const publishButton = screen.getByRole('button', {
      name: /Create link/i,
    })

    expect(publishButton).toBeEnabled()
  })

  it('calls onClose when close button is clicked', async () => {
    renderComponent()
    await flushPromises()

    const closeButton = screen.getByRole('button', { name: 'Close' })
    await userEvent.click(closeButton)

    expect(onClose).toHaveBeenCalled()
  })

  it('publishes using acknowledged assets from initial load', async () => {
    const initialShareableAssets = [
      {
        id: 'local-photo-id',
        name: 'photo.png',
        preview_url: '',
        storage_url: '',
        model: false,
        public: false,
        in_library: false,
      },
      {
        id: 'local-model-id',
        name: 'model.safetensors',
        preview_url: '',
        storage_url: '',
        model: true,
        public: false,
        in_library: false,
      },
    ]

    mockGetShareableAssets.mockResolvedValueOnce(initialShareableAssets)

    renderComponent()
    await flushPromises()

    const checkbox = screen.getByRole('checkbox')
    await userEvent.click(checkbox)
    await nextTick()

    const publishButton = screen.getByRole('button', {
      name: /Create link/i,
    })

    await userEvent.click(publishButton)
    await flushPromises()

    expect(mockGetShareableAssets).toHaveBeenCalledTimes(1)
    expect(mockPublishWorkflow).toHaveBeenCalledWith(
      'workflows/test.json',
      initialShareableAssets,
    )
    expect(useTelemetry()?.trackShareFlow).toHaveBeenCalledWith({
      step: 'link_created',
      source: 'graph_mode',
      view_mode: 'graph',
      is_app_mode: false,
      share_id: 'test-123',
    })
  })

  it('tracks copied share link with share id', async () => {
    mockGetPublishStatus.mockResolvedValue({
      isPublished: true,
      shareId: 'copy-123',
      shareUrl: 'https://comfy.org/shared/copy-123',
      publishedAt: new Date('2026-01-15'),
    })

    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByRole('button', { name: /Copy link/i }))

    expect(useTelemetry()?.trackShareFlow).toHaveBeenCalledWith({
      step: 'link_copied',
      source: 'graph_mode',
      view_mode: 'graph',
      is_app_mode: false,
      share_id: 'copy-123',
    })
  })

  it('shows update button when workflow was saved after last publish', async () => {
    const publishedAt = new Date('2026-01-15T00:00:00Z')
    const savedAfterPublishMs = publishedAt.getTime() + 60_000

    Object.assign(useWorkflowStore(), {
      activeWorkflow: {
        path: 'workflows/test.json',
        directory: 'workflows',
        filename: 'test.json',
        isTemporary: false,
        isModified: false,
        lastModified: savedAfterPublishMs,
      },
    })
    mockGetPublishStatus.mockResolvedValue({
      isPublished: true,
      shareId: 'abc-123',
      shareUrl: 'https://comfy.org/shared/abc-123',
      publishedAt,
    })

    const { container } = renderComponent()
    await flushPromises()

    expect(container.textContent).toContain('You have made changes...')
    expect(container.textContent).toContain('Update link')
  })

  it('shows copy URL when workflow has not changed since publish', async () => {
    const publishedAt = new Date('2026-01-15T00:00:00Z')
    const savedBeforePublishMs = publishedAt.getTime() - 60_000

    Object.assign(useWorkflowStore(), {
      activeWorkflow: {
        path: 'workflows/test.json',
        directory: 'workflows',
        filename: 'test.json',
        isTemporary: false,
        isModified: false,
        lastModified: savedBeforePublishMs,
      },
    })
    mockGetPublishStatus.mockResolvedValue({
      isPublished: true,
      shareId: 'abc-123',
      shareUrl: 'https://comfy.org/shared/abc-123',
      publishedAt,
    })

    const { container } = renderComponent()
    await flushPromises()

    expect(container.textContent).toContain('Anyone with this link...')
    expect(container.textContent).not.toContain('Update link')
  })

  describe('saving an unsaved workflow', () => {
    const temporaryWorkflow = {
      path: 'workflows/Unsaved Workflow.json',
      directory: 'workflows',
      filename: 'Unsaved Workflow',
      isTemporary: true,
      isModified: false,
      lastModified: 1000,
    }

    async function saveAs(name: string) {
      const nameInput = screen.getByRole('textbox', { name: 'Workflow name' })
      await userEvent.clear(nameInput)
      await userEvent.type(nameInput, name)
      await userEvent.click(
        screen.getByRole('button', { name: 'Save workflow' }),
      )
      await flushPromises()
    }

    beforeEach(() => {
      Object.assign(useWorkflowStore(), { activeWorkflow: temporaryWorkflow })
    })

    it('saves under the typed name and offers the share link', async () => {
      vi.mocked(useWorkflowService().saveWorkflowAs).mockImplementation(
        async (_, options) => {
          Object.assign(useWorkflowStore(), {
            activeWorkflow: {
              ...temporaryWorkflow,
              path: `workflows/${options?.filename}.json`,
              isTemporary: false,
            },
          })
          return true
        },
      )
      renderComponent()
      await flushPromises()

      await saveAs('portrait')

      expect(mockGetPublishStatus).toHaveBeenCalledWith(
        'workflows/portrait.json',
      )
      expect(
        screen.getByRole('button', { name: 'Create link' }),
      ).toBeInTheDocument()
    })

    it('keeps the save step and the typed name when the save is declined', async () => {
      vi.mocked(useWorkflowService().saveWorkflowAs).mockResolvedValue(false)
      renderComponent()
      await flushPromises()

      await saveAs('portrait')

      expect(
        screen.getByRole('textbox', { name: 'Workflow name' }),
      ).toHaveValue('portrait')
    })

    it('drops the folder from the name once a declined save has moved the workflow there', async () => {
      vi.mocked(useWorkflowService().saveWorkflowAs).mockImplementation(
        async () => {
          Object.assign(useWorkflowStore(), {
            activeWorkflow: {
              ...temporaryWorkflow,
              path: 'workflows/clients/portrait.json',
              directory: 'workflows/clients',
              filename: 'portrait',
            },
          })
          return false
        },
      )
      renderComponent()
      await flushPromises()

      await saveAs('clients/portrait')

      expect(
        screen.getByRole('textbox', { name: 'Workflow name' }),
      ).toHaveValue('portrait')
    })

    it('hands a failed save to the shared error handler', async () => {
      const failure = new Error('Error storing user data file')
      vi.mocked(useWorkflowService().saveWorkflowAs).mockRejectedValue(failure)
      renderComponent()
      await flushPromises()

      await saveAs('portrait')

      expect(useErrorHandling().toastErrorHandler).toHaveBeenCalledWith(failure)
    })
  })

  describe('error and edge cases', () => {
    it('renders unsaved state when workflow is temporary', async () => {
      Object.assign(useWorkflowStore(), {
        activeWorkflow: {
          path: 'workflows/Unsaved Workflow.json',
          directory: 'workflows',
          filename: 'Unsaved Workflow.json',
          isTemporary: true,
          isModified: false,
          lastModified: 1000,
        },
      })
      const { container } = renderComponent()
      await flushPromises()

      expect(container.textContent).toContain(
        'You must save your workflow before sharing.',
      )
      expect(container.textContent).toContain('Workflow name')
    })

    it('shows error toast when getPublishStatus rejects', async () => {
      mockGetPublishStatus.mockRejectedValue(new Error('Server down'))

      const { container } = renderComponent()
      await flushPromises()

      expect(container.textContent).toContain('Create link')
      expect(useToast().error).toHaveBeenCalledWith(
        'Failed to load publish status',
      )
    })

    it('shows error toast and stays unshared on project_content_not_publishable refusal', async () => {
      mockGetShareableAssets.mockResolvedValue([])

      const { container } = renderComponent()
      await flushPromises()

      mockPublishWorkflow.mockResolvedValue({
        ok: false,
        reason: 'project_content_not_publishable',
        message: 'Content in a project cannot be published.',
      })

      await userEvent.click(
        screen.getByRole('button', { name: /Create link/i }),
      )
      await flushPromises()

      expect(container.textContent).not.toContain('Anyone with this link...')
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Content in a project cannot be published.',
      })
    })

    it('shows error toast when publishWorkflow rejects', async () => {
      mockGetShareableAssets.mockResolvedValue([])

      const { container } = renderComponent()
      await flushPromises()

      mockPublishWorkflow.mockRejectedValue(new Error('Publish failed'))

      const publishButton = screen.getByRole('button', {
        name: /Create link/i,
      })
      await userEvent.click(publishButton)
      await flushPromises()

      expect(container.textContent).not.toContain('Anyone with this link...')
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Publish failed',
      })
    })

    it('renders unsaved state when no active workflow exists', async () => {
      Object.assign(useWorkflowStore(), { activeWorkflow: null })
      const { container } = renderComponent()
      await flushPromises()

      expect(container.textContent).toContain(
        'You must save your workflow before sharing.',
      )
    })

    it('does not call publishWorkflow when workflow is null during publish', async () => {
      mockGetShareableAssets.mockResolvedValue([])

      renderComponent()
      await flushPromises()

      Object.assign(useWorkflowStore(), { activeWorkflow: null })

      const publishButton = screen.getByRole('button', {
        name: /Create link/i,
      })
      await userEvent.click(publishButton)
      await flushPromises()

      expect(mockPublishWorkflow).not.toHaveBeenCalled()
    })

    it('does not switch to publishToHub mode when flag is disabled', async () => {
      const { container } = renderComponent()
      await flushPromises()

      expect(screen.queryByTestId('publish-tab-panel')).not.toBeInTheDocument()
      expect(container.textContent).not.toContain('Publish')
    })
  })
})
