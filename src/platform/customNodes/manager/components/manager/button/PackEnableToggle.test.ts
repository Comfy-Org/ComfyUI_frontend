import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { debounce } from 'es-toolkit/compat'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'

import PackEnableToggle from './PackEnableToggle.vue'

vi.mock(import('es-toolkit/compat'), { spy: true })
vi.mocked(debounce).mockImplementation((fn) =>
  Object.assign(fn, { cancel: vi.fn(), flush: vi.fn() })
)

const {
  acknowledgmentState,
  mockMarkConflictsAsSeen,
  mockShowImportFailedDialog,
  mockShowNodeConflictDialog
} = vi.hoisted(() => ({
  acknowledgmentState: {
    value: {
      modal_dismissed: false,
      red_dot_dismissed: false,
      warning_banner_dismissed: false
    }
  },
  mockMarkConflictsAsSeen: vi.fn(),
  mockShowImportFailedDialog: vi.fn(),
  mockShowNodeConflictDialog: vi.fn()
}))

vi.mock<unknown>(
  import('@/platform/customNodes/manager/composables/useConflictAcknowledgment'),

  () => ({
    useConflictAcknowledgment: () => ({
      acknowledgmentState,
      markConflictsAsSeen: mockMarkConflictsAsSeen
    })
  })
)

vi.mock<unknown>(
  import('@/platform/customNodes/manager/composables/useImportFailedDetection'),

  () => ({
    useImportFailedDetection: () => ({
      showImportFailedDialog: mockShowImportFailedDialog
    })
  })
)

vi.mock<unknown>(
  import('@/platform/customNodes/manager/composables/dialogs/useNodeConflictDialog'),

  () => ({
    useNodeConflictDialog: () => ({ show: mockShowNodeConflictDialog })
  })
)

const mockNodePack = {
  id: 'test-pack',
  name: 'Test Pack',
  latest_version: {
    version: '1.0.0',
    createdAt: '2023-01-01T00:00:00Z'
  }
}

let mockGetConflictsForPackageByID: ReturnType<
  typeof vi.mocked<
    ReturnType<typeof useConflictDetectionStore>['getConflictsForPackageByID']
  >
>

describe('PackEnableToggle', () => {
  const user = userEvent.setup()

  beforeEach(() => {
    vi.mocked(debounce).mockImplementation((fn) =>
      Object.assign(fn, { cancel: vi.fn(), flush: vi.fn() })
    )
    mockGetConflictsForPackageByID = vi.fn()
    Object.assign(useConflictDetectionStore(), {
      getConflictsForPackageByID: mockGetConflictsForPackageByID
    })
    vi.mocked(useComfyManagerStore().enablePack)
      .mockReset()
      .mockResolvedValue(undefined)
    vi.mocked(useComfyManagerStore().disablePack)
      .mockReset()
      .mockResolvedValue(undefined)
    mockGetConflictsForPackageByID.mockReset().mockReturnValue(undefined)
    acknowledgmentState.value.modal_dismissed = false
  })

  function renderComponent({
    props = {},
    installedPacks = {}
  }: {
    props?: Record<string, unknown>
    installedPacks?: ReturnType<typeof useComfyManagerStore>['installedPacks']
  } = {}) {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: enMessages }
    })

    useComfyManagerStore().installedPacks = installedPacks

    return render(PackEnableToggle, {
      props: {
        nodePack: mockNodePack,
        ...props
      },
      global: {
        plugins: [i18n]
      }
    })
  }

  it.for([
    { name: 'once its conflict is acknowledged', modalDismissed: true },
    { name: 'with a conflict not yet acknowledged', modalDismissed: false }
  ])(
    'locks the switch while the pack has a reserved action, $name',
    ({ modalDismissed }) => {
      acknowledgmentState.value.modal_dismissed = modalDismissed
      mockGetConflictsForPackageByID.mockReturnValue({
        package_id: 'test-pack',
        package_name: 'Test Pack',
        has_conflict: true,
        conflicts: [
          {
            type: 'comfyui_version',
            current_value: '1.0.0',
            required_value: '2.0.0'
          }
        ],
        is_compatible: false
      })
      vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
      vi.mocked(useComfyManagerStore().getReservedAction).mockReturnValue({
        kind: 'disable',
        version: null
      })
      renderComponent()

      expect(
        screen.getByRole('switch', { name: 'Enable or disable pack' })
      ).toBeDisabled()
    }
  )

  it('renders a toggle switch', () => {
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
    renderComponent()

    expect(
      screen.getByRole('switch', { name: 'Enable or disable pack' })
    ).toBeInTheDocument()
  })

  it('checks if pack is enabled on mount', () => {
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
    renderComponent()

    expect(useComfyManagerStore().isPackEnabled).toHaveBeenCalledWith(
      mockNodePack.id
    )
  })

  it('sets toggle to on when pack is enabled', () => {
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
    renderComponent()

    expect(screen.getByRole('switch')).toBeChecked()
  })

  it('sets toggle to off when pack is disabled', () => {
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(false)
    renderComponent()

    expect(screen.getByRole('switch')).not.toBeChecked()
  })

  it('calls enablePack when toggle is switched on', async () => {
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(false)
    renderComponent()

    await user.click(screen.getByRole('switch'))

    expect(useComfyManagerStore().enablePack).toHaveBeenCalledWith(
      expect.objectContaining({
        id: mockNodePack.id,
        version: mockNodePack.latest_version.version
      })
    )
  })

  it('calls disablePack when toggle is switched off', async () => {
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
    renderComponent()

    await user.click(screen.getByRole('switch'))

    expect(useComfyManagerStore().disablePack).toHaveBeenCalledWith(
      expect.objectContaining({
        id: mockNodePack.id,
        version: mockNodePack.latest_version.version
      })
    )
  })

  it('disables toggle while loading', async () => {
    let resolvePendingPromise: () => void
    const pendingPromise = new Promise<void>((resolve) => {
      resolvePendingPromise = resolve
    })
    vi.mocked(useComfyManagerStore().enablePack).mockReturnValue(pendingPromise)

    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(false)
    renderComponent()

    await user.click(screen.getByRole('switch'))
    await nextTick()
    expect(screen.getByRole('switch')).toBeDisabled()

    resolvePendingPromise!()
    await pendingPromise
    await nextTick()
    expect(screen.getByRole('switch')).not.toBeDisabled()
  })

  it('opens the conflict dialog when the readonly switch receives focus', async () => {
    mockGetConflictsForPackageByID.mockReturnValue({
      package_id: 'test-pack',
      package_name: 'Test Pack',
      has_conflict: true,
      conflicts: [
        {
          type: 'comfyui_version',
          current_value: '1.0.0',
          required_value: '2.0.0'
        }
      ],
      is_compatible: false
    })
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
    renderComponent()

    const control = screen.getByRole('switch')
    expect(control).toHaveAttribute('aria-readonly', 'true')

    await user.tab()
    await user.tab()

    expect(control).toHaveFocus()
    expect(mockShowNodeConflictDialog).toHaveBeenCalledTimes(1)
  })

  describe('conflict warning button', () => {
    const warningLabel = enMessages.manager.conflicts.warningTooltip

    it('explains the conflict and opens the conflict dialog when clicked', async () => {
      mockGetConflictsForPackageByID.mockReturnValue({
        package_id: 'test-pack',
        package_name: 'Test Pack',
        has_conflict: true,
        conflicts: [
          {
            type: 'import_failed',
            current_value: 'installed',
            required_value: 'error message'
          }
        ],
        is_compatible: false
      })
      vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
      renderComponent()

      const warningButton = screen.getByRole('button', { name: warningLabel })
      await user.hover(warningButton)
      expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
        warningLabel
      )
      await user.click(warningButton)

      expect(mockShowImportFailedDialog).toHaveBeenCalledOnce()
    })

    it('is absent when the package has no conflicts', () => {
      mockGetConflictsForPackageByID.mockReturnValue(undefined)
      vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
      renderComponent()

      expect(
        screen.queryByRole('button', { name: warningLabel })
      ).not.toBeInTheDocument()
    })
  })
})
