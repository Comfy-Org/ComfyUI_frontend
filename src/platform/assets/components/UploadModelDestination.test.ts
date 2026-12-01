import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { modelFileUploadApi } from '@/platform/assets/services/modelFileUploadApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { deploymentModelUploadApi } from '@/platform/workspace/api/deploymentModelUploadApi'
import type {
  DeploymentModelOutcome,
  DeploymentModelUploadResult
} from '@/platform/workspace/api/deploymentModelUploadApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'

import UploadModelDialog from '@/platform/assets/components/UploadModelDialog.vue'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en: enMessages },
  missingWarn: false,
  fallbackWarn: false
})

const copy = enMessages.assetBrowser.fileUpload
const lora = new File(['0123456789'], 'my_style_v2.safetensors')

function renderDialog(
  props: InstanceType<typeof UploadModelDialog>['$props'] = {}
) {
  return render(UploadModelDialog, {
    props,
    global: { plugins: [i18n], stubs: { VideoHelpDialog: true } }
  })
}

function pickDeployment(buildId?: string) {
  Object.assign(useDeploymentPickStore(), {
    bootDeployment: {
      deployment_id: 'dep-1',
      release_id: 'release-1',
      build_id: buildId,
      status: 'ready',
      can_start: false,
      created_at: '2026-10-01T00:00:00Z'
    }
  })
  Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
}

function linkInput() {
  return screen.queryByPlaceholderText(
    enMessages.assetBrowser.genericLinkPlaceholder
  )
}

describe('UploadModelDialog destination', () => {
  beforeEach(() => {
    const flags = vi.mocked(useFeatureFlags().flags)
    flags.modelUploadFolders = ['checkpoints', 'loras']
    vi.mocked(api.getModelFolders).mockResolvedValue([
      { name: 'loras', folders: [] },
      { name: 'checkpoints', folders: [] }
    ])
  })

  it("is today's dialog with no deployment picked", () => {
    renderDialog()

    expect(screen.queryByText(copy.destination)).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(linkInput()).toBeInTheDocument()
    expect(screen.getByText(copy.choose)).toBeInTheDocument()
  })

  it('keeps the workspace library chosen with a deployment picked', () => {
    pickDeployment()
    renderDialog()

    expect(screen.getByRole('radio', { name: copy.toLibrary })).toBeChecked()
    expect(
      screen.getByRole('radio', { name: copy.toDeployment })
    ).not.toBeChecked()
    expect(linkInput()).toBeInTheDocument()
  })

  it('asks only for a file once this deployment is chosen', async () => {
    pickDeployment()
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByRole('radio', { name: copy.toDeployment }))

    expect(linkInput()).not.toBeInTheDocument()
    expect(screen.getByText(copy.dropAlone)).toBeInTheDocument()
    expect(screen.getByText(copy.choose)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: enMessages.g.continue })
    ).not.toBeInTheDocument()
  })

  it('opens on this deployment when asked, and adds the file there', async () => {
    pickDeployment()
    const library = vi.spyOn(modelFileUploadApi, 'uploadModelFile')
    let finish!: (result: DeploymentModelUploadResult) => void
    const send = vi
      .spyOn(deploymentModelUploadApi, 'uploadModelToDeployment')
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
    let settle!: (outcome: DeploymentModelOutcome) => void
    vi.spyOn(
      deploymentModelUploadApi,
      'waitForDeploymentModel'
    ).mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      })
    )
    const user = userEvent.setup()
    renderDialog({ initialDestination: 'deployment' })

    expect(screen.getByRole('radio', { name: copy.toDeployment })).toBeChecked()
    expect(linkInput()).not.toBeInTheDocument()

    await user.upload(screen.getByTestId('upload-model-file-input'), lora)
    expect(screen.getByRole('radio', { name: copy.toDeployment })).toBeChecked()
    await user.click(screen.getByRole('button', { name: copy.upload }))

    expect(await screen.findByText(copy.checking)).toBeInTheDocument()
    finish({ ok: true, modelId: 'model-1', blobId: 'blob-1' })
    expect(await screen.findByText(copy.addingToDeployment)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: enMessages.g.close })
    ).toBeInTheDocument()

    settle('ready')
    expect(await screen.findByText(copy.ready)).toBeInTheDocument()
    expect(screen.getByText(copy.findInLoader)).toBeInTheDocument()
    expect(send).toHaveBeenCalledOnce()
    expect(library).not.toHaveBeenCalled()
  })

  it('offers this deployment, its build link and a file while the library takes no files', async () => {
    vi.mocked(useFeatureFlags().flags).modelUploadFolders = []
    pickDeployment()
    vi.spyOn(usePlatformFrameStore(), 'isAvailable').mockReturnValue(true)
    const send = vi
      .spyOn(deploymentModelUploadApi, 'uploadModelToDeployment')
      .mockResolvedValue({ ok: false, reason: 'refused', message: 'Busy' })
    const user = userEvent.setup()
    renderDialog({ initialDestination: 'deployment' })

    expect(screen.getByRole('radio', { name: copy.toDeployment })).toBeChecked()
    expect(
      screen.getByRole('button', { name: copy.addToBuild })
    ).toBeInTheDocument()
    expect(linkInput()).not.toBeInTheDocument()

    await user.upload(screen.getByTestId('upload-model-file-input'), lora)
    const uploadButton = screen.getByRole('button', { name: copy.upload })
    await vi.waitFor(() => expect(uploadButton).toBeEnabled())
    await user.click(uploadButton)

    expect(send).toHaveBeenCalledWith(
      lora,
      { workspaceId: 'ws-1', deploymentId: 'dep-1' },
      expect.objectContaining({ type: 'loras' })
    )
  })

  it.for([
    { answer: 'fails', first: () => Promise.reject(new Error('offline')) },
    { answer: 'lists none', first: () => Promise.resolve([]) }
  ])(
    "says the model types didn't load when the request $answer, and loads them again on Try again",
    async ({ first }) => {
      pickDeployment()
      vi.mocked(api.getModelFolders).mockImplementationOnce(first)
      const user = userEvent.setup()
      renderDialog({ initialDestination: 'deployment' })

      await user.upload(screen.getByTestId('upload-model-file-input'), lora)
      expect(await screen.findByText(copy.typesNotLoaded)).toBeInTheDocument()
      const uploadButton = screen.getByRole('button', { name: copy.upload })
      expect(uploadButton).toBeDisabled()

      await user.click(screen.getByRole('button', { name: copy.tryAgain }))

      await vi.waitFor(() => expect(uploadButton).toBeEnabled())
      expect(screen.queryByText(copy.typesNotLoaded)).not.toBeInTheDocument()
    }
  )

  it('names this deployment on the button again once it is chosen back after the library fallback', async () => {
    pickDeployment()
    vi.spyOn(
      deploymentModelUploadApi,
      'uploadModelToDeployment'
    ).mockResolvedValue({ ok: false, reason: 'notOn' })
    const user = userEvent.setup()
    renderDialog({ initialDestination: 'deployment' })

    await user.upload(screen.getByTestId('upload-model-file-input'), lora)
    const uploadButton = screen.getByRole('button', { name: copy.upload })
    await vi.waitFor(() => expect(uploadButton).toBeEnabled())
    await user.click(uploadButton)
    expect(
      await screen.findByRole('button', { name: copy.uploadToLibrary })
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: copy.toLibrary })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: copy.toDeployment }))

    expect(
      screen.getByRole('button', { name: copy.tryAgain })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: copy.uploadToLibrary })
    ).not.toBeInTheDocument()
  })

  it.for([
    {
      case: 'this deployment with a build',
      buildId: 'build-1',
      destination: 'deployment' as const,
      shown: true
    },
    {
      case: 'this deployment without a build',
      buildId: undefined,
      destination: 'deployment' as const,
      shown: false
    },
    {
      case: 'the workspace library',
      buildId: 'build-1',
      destination: 'library' as const,
      shown: false
    }
  ])(
    'offers adding to the build, unticked, only for $case',
    ({ buildId, destination, shown }) => {
      pickDeployment(buildId)
      renderDialog({ initialDestination: destination })

      const uncheckedBox = screen.queryByRole('checkbox', {
        name: copy.alsoToBuild,
        checked: false
      })
      expect(uncheckedBox !== null).toBe(shown)
    }
  )

  async function uploadAlsoToBuild() {
    pickDeployment('build-1')
    let finish!: (result: DeploymentModelUploadResult) => void
    vi.spyOn(
      deploymentModelUploadApi,
      'uploadModelToDeployment'
    ).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    vi.spyOn(
      deploymentModelUploadApi,
      'waitForDeploymentModel'
    ).mockResolvedValue('ready')
    const user = userEvent.setup()
    renderDialog({ initialDestination: 'deployment' })

    await user.click(screen.getByRole('checkbox', { name: copy.alsoToBuild }))
    await user.upload(screen.getByTestId('upload-model-file-input'), lora)
    const uploadButton = screen.getByRole('button', { name: copy.upload })
    await vi.waitFor(() => expect(uploadButton).toBeEnabled())
    await user.click(uploadButton)
    finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
  }

  it('says the build is getting a new version once the deployment has the file', async () => {
    const addToBuild = vi
      .spyOn(workspaceApi, 'addDeploymentBuildModel')
      .mockResolvedValue({ releaseId: 'release-2' })

    await uploadAlsoToBuild()

    expect(await screen.findByText(copy.ready)).toBeInTheDocument()
    expect(await screen.findByText(copy.addedToBuild)).toBeInTheDocument()
    expect(addToBuild).toHaveBeenCalledExactlyOnceWith('ws-1', 'dep-1', {
      blobId: 'blob-9',
      type: 'loras',
      filename: lora.name
    })
  })

  it("says the build wasn't changed on its own line and still shows the deployment ready", async () => {
    const message =
      'The build already has another loras/my_style_v2.safetensors.'
    vi.spyOn(workspaceApi, 'addDeploymentBuildModel').mockRejectedValue(
      new WorkspaceApiError(message, 409, 'MODEL_NAME_TAKEN')
    )

    await uploadAlsoToBuild()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${copy.notAddedToBuild} ${message}`
    )
    expect(await screen.findByText(copy.ready)).toBeInTheDocument()
    expect(screen.getByText(copy.findInLoader)).toBeInTheDocument()
    expect(screen.queryByText(copy.addedToBuild)).not.toBeInTheDocument()
  })

  it.for([
    {
      case: 'this deployment from a build',
      destination: 'deployment' as const,
      linkShown: false
    },
    {
      case: 'the workspace library',
      destination: 'library' as const,
      linkShown: true
    }
  ])(
    'shows the build link only where the build box is not offered, for $case',
    ({ destination, linkShown }) => {
      pickDeployment('build-1')
      vi.spyOn(usePlatformFrameStore(), 'isAvailable').mockReturnValue(true)
      renderDialog({ initialDestination: destination })

      const link = screen.queryByRole('button', { name: copy.addToBuild })
      expect(link !== null).toBe(linkShown)
    }
  )

  it('offers no build link with no deployment picked', () => {
    renderDialog()

    expect(
      screen.queryByRole('button', { name: copy.addToBuild })
    ).not.toBeInTheDocument()
  })

  it("opens the deployment's build step from the build link", async () => {
    pickDeployment()
    const frames = usePlatformFrameStore()
    vi.spyOn(frames, 'isAvailable').mockReturnValue(true)
    const open = vi.spyOn(frames, 'open').mockReturnValue(true)
    const close = vi.spyOn(useDialogStore(), 'closeDialog')
    const user = userEvent.setup()
    renderDialog({ initialDestination: 'deployment' })

    await user.click(screen.getByRole('button', { name: copy.addToBuild }))

    expect(open).toHaveBeenCalledWith(
      { step: 'models', deploymentId: 'dep-1' },
      'model_library'
    )
    expect(close).toHaveBeenCalledWith({ key: 'upload-model' })
  })
})
