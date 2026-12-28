import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import ComfyHubPublishDialog from '@/platform/workflow/sharing/components/publish/ComfyHubPublishDialog.vue'
import type { ComfyHubPublishFormData } from '@/platform/workflow/sharing/types/comfyHubTypes'

const mockFetchProfile = vi.hoisted(() => vi.fn())
const mockGoToStep = vi.hoisted(() => vi.fn())
const mockGoNext = vi.hoisted(() => vi.fn())
const mockGoBack = vi.hoisted(() => vi.fn())
const mockOpenProfileCreationStep = vi.hoisted(() => vi.fn())
const mockCloseProfileCreationStep = vi.hoisted(() => vi.fn())
const mockApplyPrefill = vi.hoisted(() => vi.fn())
const mockCachePublishPrefill = vi.hoisted(() => vi.fn())
const mockGetCachedPrefill = vi.hoisted(() => vi.fn())
const mockSubmitToComfyHub = vi.hoisted(() => vi.fn())
const mockGetPublishStatus = vi.hoisted(() => vi.fn())
const mockFormDataHolder = vi.hoisted(
  (): { value: ComfyHubPublishFormData | null } => ({ value: null }),
)

vi.mock<unknown>(
  import('@/platform/workflow/sharing/composables/useComfyHubProfileGate'),
  () => ({
    useComfyHubProfileGate: () => ({
      fetchProfile: mockFetchProfile,
    }),
  }),
)

vi.mock<unknown>(
  import('@/platform/workflow/sharing/composables/useComfyHubPublishWizard'),
  () => {
    mockFormDataHolder.value = {
      name: '',
      description: '',
      tags: [],
      models: [],
      customNodes: [],
      thumbnailType: 'image',
      thumbnailFile: null,
      thumbnailUrl: null,
      existingThumbnailType: null,
      comparisonBeforeFile: null,
      comparisonAfterFile: null,
      comparisonAfterUrl: null,
      exampleImages: [],
      tutorialUrl: '',
      metadata: {},
    }
    return {
      useComfyHubPublishWizard: () => ({
        currentStep: ref('finish'),
        formData: ref(mockFormDataHolder.value),
        isFirstStep: ref(false),
        isLastStep: ref(true),
        goToStep: mockGoToStep,
        goNext: mockGoNext,
        goBack: mockGoBack,
        openProfileCreationStep: mockOpenProfileCreationStep,
        closeProfileCreationStep: mockCloseProfileCreationStep,
        applyPrefill: mockApplyPrefill,
      }),
      cachePublishPrefill: mockCachePublishPrefill,
      getCachedPrefill: mockGetCachedPrefill,
    }
  },
)

vi.mock(
  import('@/platform/workflow/sharing/composables/useComfyHubPublishSubmission'),
  () => ({
    useComfyHubPublishSubmission: () => ({
      submitToComfyHub: mockSubmitToComfyHub,
    }),
  }),
)

vi.mock<unknown>(
  import('@/platform/workflow/sharing/services/workflowShareService'),
  () => ({
    useWorkflowShareService: () => ({
      getPublishStatus: mockGetPublishStatus,
    }),
  }),
)

vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@/platform/workflow/management/services/workflowService'))

function setActiveWorkflow(workflow: Partial<LoadedComfyWorkflow>) {
  useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>(workflow)
}

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        shareWorkflow: {
          workflowNameLabel: 'Workflow name',
          saveButton: 'Save workflow',
        },
        comfyHubPublish: {
          title: 'Publish to Comfy Workflows',
          publishFailedTitle: 'Publish failed',
          publishFailedDescription:
            'Something went wrong while publishing your workflow. Please try again.',
          publishFailedDescriptionWithReason:
            'Something went wrong while publishing your workflow: {reason}',
          publishSuccessTitle: 'Published successfully',
          publishSuccessDescription:
            'Your workflow is now live on Comfy Workflows.',
        },
      },
    },
  })
}

async function flushPromises() {
  await new Promise((r) => setTimeout(r, 0))
}

describe('ComfyHubPublishDialog', () => {
  const onClose = vi.fn()

  beforeEach(() => {
    setActiveWorkflow({
      path: 'workflows/test.json',
      filename: 'test.json',
      directory: 'workflows',
      isTemporary: false,
      isModified: false,
    })
    mockFetchProfile.mockResolvedValue(null)
    mockSubmitToComfyHub.mockResolvedValue({
      ok: true,
      data: { id: 'wf-1', name: 'My Workflow' },
    })
    if (mockFormDataHolder.value) mockFormDataHolder.value.name = ''
    mockGetCachedPrefill.mockReturnValue(null)
    mockGetPublishStatus.mockResolvedValue({
      isPublished: false,
      shareId: null,
      shareUrl: null,
      publishedAt: null,
      prefill: null,
    })
  })

  function renderComponent() {
    return render(ComfyHubPublishDialog, {
      props: { onClose },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          BaseModalLayout: {
            template:
              '<div data-testid="base-modal-layout"><slot name="leftPanelHeaderTitle" /><slot name="leftPanel" /><slot name="header" /><slot name="content" /></div>',
          },
          ComfyHubPublishNav: {
            template: '<nav data-testid="publish-nav" />',
            props: ['currentStep'],
          },
          'comfy-hub-publish-nav': {
            template: '<nav data-testid="publish-nav" />',
            props: ['currentStep'],
          },
          ComfyHubPublishWizardContent: {
            template:
              '<div :data-is-publishing="$props.isPublishing"><button data-testid="require-profile" @click="$props.onRequireProfile()" /><button data-testid="gate-complete" @click="$props.onGateComplete()" /><button data-testid="gate-close" @click="$props.onGateClose()" /><button data-testid="publish" @click="$props.onPublish()" /></div>',
            props: [
              'currentStep',
              'formData',
              'isFirstStep',
              'isLastStep',
              'isPublishing',
              'onGoNext',
              'onGoBack',
              'onPublish',
              'onRequireProfile',
              'onGateComplete',
              'onGateClose',
            ],
          },
        },
      },
    })
  }

  it('starts in publish wizard mode and prefetches profile asynchronously', async () => {
    renderComponent()
    await flushPromises()

    expect(mockFetchProfile).toHaveBeenCalledWith()
  })

  it('switches to profile creation step when final-step publish requires profile', async () => {
    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByTestId('require-profile'))

    expect(mockOpenProfileCreationStep).toHaveBeenCalledOnce()
  })

  it('returns to finish state after gate complete and does not auto-close', async () => {
    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByTestId('require-profile'))
    await userEvent.click(screen.getByTestId('gate-complete'))

    expect(mockOpenProfileCreationStep).toHaveBeenCalledOnce()
    expect(mockCloseProfileCreationStep).toHaveBeenCalledOnce()
    expect(mockFetchProfile).toHaveBeenCalledWith({ force: true })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('returns to finish state when profile gate is closed', async () => {
    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByTestId('require-profile'))
    await userEvent.click(screen.getByTestId('gate-close'))

    expect(mockOpenProfileCreationStep).toHaveBeenCalledOnce()
    expect(mockCloseProfileCreationStep).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })

  describe('saving an unsaved workflow', () => {
    const temporaryWorkflow = {
      path: 'workflows/Unsaved Workflow.json',
      filename: 'Unsaved Workflow',
      directory: 'workflows',
      isTemporary: true,
      isModified: false,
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
      setActiveWorkflow(temporaryWorkflow)
    })

    it('saves under the typed name and moves on to the wizard', async () => {
      vi.mocked(useWorkflowService().saveWorkflowAs).mockImplementation(
        async (_, options) => {
          setActiveWorkflow({
            ...temporaryWorkflow,
            path: `workflows/${options?.filename}.json`,
            isTemporary: false,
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
      expect(screen.getByTestId('publish')).toBeInTheDocument()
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
          setActiveWorkflow({
            ...temporaryWorkflow,
            path: 'workflows/clients/portrait.json',
            directory: 'workflows/clients',
            filename: 'portrait',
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
      expect(mockGetPublishStatus).not.toHaveBeenCalled()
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

  it('closes dialog after successful publish', async () => {
    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(mockSubmitToComfyHub).toHaveBeenCalledOnce()
    expect(useToast().success).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps the local workflow name when the Hub title differs', async () => {
    renderComponent()
    await flushPromises()
    if (mockFormDataHolder.value) {
      mockFormDataHolder.value.name = 'Published title'
    }

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(mockSubmitToComfyHub).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Published title' }),
    )
    expect(useWorkflowService().renameWorkflow).not.toHaveBeenCalled()
  })

  it('does not close when publish submission fails', async () => {
    mockSubmitToComfyHub.mockRejectedValueOnce(new Error('submit failed'))
    renderComponent()
    await flushPromises()
    if (mockFormDataHolder.value) mockFormDataHolder.value.name = 'renamed'

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(mockSubmitToComfyHub).toHaveBeenCalledOnce()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error' }),
    ])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows the backend error message when publish rejects with an Error', async () => {
    mockSubmitToComfyHub.mockRejectedValueOnce(
      new Error(
        'unsupported content type "video/quicktime"; allowed: image/png, image/jpeg, video/mp4',
      ),
    )
    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(useToast().error).toHaveBeenCalledWith(expect.any(String), {
      description:
        'Something went wrong while publishing your workflow: unsupported content type "video/quicktime"; allowed: image/png, image/jpeg, video/mp4',
    })
  })

  it('shows a generic error toast without crashing when publish rejects with a non-Error value', async () => {
    mockSubmitToComfyHub.mockRejectedValueOnce(undefined)
    renderComponent()
    await flushPromises()

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(useToast().error).toHaveBeenCalledWith(expect.any(String), {
      description:
        'Something went wrong while publishing your workflow. Please try again.',
    })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows refusal toast without closing or caching on project_content_not_publishable and allows retry', async () => {
    const refusalMessage =
      'Content in a project cannot be published. Switch to the default project to publish.'
    setActiveWorkflow({
      path: 'workflows/project-refusal.json',
      filename: 'project-refusal',
    })
    mockSubmitToComfyHub.mockResolvedValueOnce({
      ok: false,
      reason: 'project_content_not_publishable',
      message: refusalMessage,
    })

    renderComponent()
    await flushPromises()
    if (mockFormDataHolder.value) {
      mockFormDataHolder.value.name = 'Project workflow'
    }

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(useToast().error).toHaveBeenCalledWith('Publish failed', {
      description: refusalMessage,
    })
    expect(useToast().success).not.toHaveBeenCalled()
    expect(mockCachePublishPrefill).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(mockSubmitToComfyHub).toHaveBeenCalledTimes(2)
    expect(useToast().success).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('caches the Hub title under the unchanged workflow path', async () => {
    renderComponent()
    await flushPromises()
    if (mockFormDataHolder.value) {
      mockFormDataHolder.value.name = 'Published title'
    }

    await userEvent.click(screen.getByTestId('publish'))
    await flushPromises()

    expect(mockCachePublishPrefill).toHaveBeenCalledWith(
      'workflows/test.json',
      expect.objectContaining({ name: 'Published title' }),
    )
  })

  it('applies prefill when workflow is already published with metadata', async () => {
    mockGetPublishStatus.mockResolvedValue({
      isPublished: true,
      shareId: 'abc123',
      shareUrl: 'http://localhost/?share=abc123',
      publishedAt: new Date(),
      prefill: {
        name: 'Published title',
        description: 'Existing description',
        tags: ['art', 'upscale'],
        thumbnailType: 'video',
        sampleImageUrls: ['https://example.com/img1.png'],
      },
    })

    renderComponent()
    await flushPromises()

    expect(mockApplyPrefill).toHaveBeenCalledWith({
      name: 'Published title',
      description: 'Existing description',
      tags: ['art', 'upscale'],
      thumbnailType: 'video',
      sampleImageUrls: ['https://example.com/img1.png'],
    })
  })

  it('does not apply prefill when workflow is not published', async () => {
    renderComponent()
    await flushPromises()

    expect(mockApplyPrefill).not.toHaveBeenCalled()
  })

  it('does not apply prefill when status has no prefill data', async () => {
    mockGetPublishStatus.mockResolvedValue({
      isPublished: true,
      shareId: 'abc123',
      shareUrl: 'http://localhost/?share=abc123',
      publishedAt: new Date(),
      prefill: null,
    })

    renderComponent()
    await flushPromises()

    expect(mockApplyPrefill).not.toHaveBeenCalled()
  })

  it('silently ignores prefill fetch errors', async () => {
    mockGetPublishStatus.mockRejectedValue(new Error('Network error'))

    renderComponent()
    await flushPromises()

    expect(mockApplyPrefill).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('falls back to cached prefill when the status fetch fails', async () => {
    mockGetPublishStatus.mockRejectedValue(new Error('Network error'))
    const cached = { description: 'cached' }
    mockGetCachedPrefill.mockReturnValue(cached)

    renderComponent()
    await flushPromises()

    expect(mockApplyPrefill).toHaveBeenCalledWith(cached)
  })

  it('refetches prefill when the active workflow path changes (e.g. rename)', async () => {
    renderComponent()
    await flushPromises()
    expect(mockGetPublishStatus).toHaveBeenLastCalledWith('workflows/test.json')

    mockGetPublishStatus.mockClear()
    setActiveWorkflow({
      path: 'workflows/renamed.json',
      filename: 'renamed.json',
      directory: 'workflows',
      isTemporary: false,
      isModified: false,
    })
    await nextTick()
    await flushPromises()

    expect(mockGetPublishStatus).toHaveBeenCalledWith('workflows/renamed.json')
  })

  it('does not refetch prefill when the active workflow path is unchanged', async () => {
    renderComponent()
    await flushPromises()

    mockGetPublishStatus.mockClear()
    setActiveWorkflow({
      path: 'workflows/test.json',
      filename: 'test.json',
      directory: 'workflows',
      isTemporary: false,
      isModified: true,
    })
    await nextTick()
    await flushPromises()

    expect(mockGetPublishStatus).not.toHaveBeenCalled()
  })

  it('ignores a stale prefill response after the workflow path changes', async () => {
    const stalePrefill = { description: 'stale' }
    let resolveStale: (value: unknown) => void = () => {}
    mockGetPublishStatus.mockImplementation((path: string) => {
      if (path === 'workflows/test.json') {
        return new Promise((resolve) => {
          resolveStale = resolve
        })
      }
      return Promise.resolve({
        isPublished: true,
        shareId: 'fresh',
        shareUrl: null,
        publishedAt: new Date(),
        prefill: { description: 'fresh' },
      })
    })

    renderComponent()
    await nextTick()

    setActiveWorkflow({
      path: 'workflows/renamed.json',
      filename: 'renamed.json',
      directory: 'workflows',
      isTemporary: false,
      isModified: false,
    })
    await nextTick()
    await flushPromises()

    resolveStale({
      isPublished: true,
      shareId: 'stale',
      shareUrl: null,
      publishedAt: new Date(),
      prefill: stalePrefill,
    })
    await flushPromises()

    expect(mockApplyPrefill).not.toHaveBeenCalledWith(stalePrefill)
  })
})
