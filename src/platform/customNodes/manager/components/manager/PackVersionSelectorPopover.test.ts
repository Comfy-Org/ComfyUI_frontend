import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import VerifiedIcon from '@comfyorg/design-system/icon/VerifiedIcon'
import { api } from '@/scripts/api'
import type { components } from '@/types/comfyRegistryTypes'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'

import PackVersionSelectorPopover from './PackVersionSelectorPopover.vue'

// Default mock versions for reference
const defaultMockVersions: components['schemas']['NodeVersion'][] = [
  {
    version: '1.0.0',
    status: 'NodeVersionStatusActive',
    createdAt: '2023-01-01',
    supported_os: ['windows', 'linux'],
    supported_accelerators: ['CPU'],
    supported_comfyui_version: '>=0.1.0',
    supported_comfyui_frontend_version: '>=1.0.0'
  },
  {
    version: '0.9.0',
    status: 'NodeVersionStatusActive',
    createdAt: '2022-12-01'
  },
  {
    version: '0.8.0',
    status: 'NodeVersionStatusActive',
    createdAt: '2022-11-01'
  }
]

const mockNodePack = {
  id: 'test-pack',
  name: 'Test Pack',
  status: 'NodeStatusActive' as const,
  latest_version: {
    version: '1.0.0',
    supported_os: ['windows', 'linux'],
    supported_accelerators: ['CPU'],
    supported_comfyui_version: '>=0.1.0',
    supported_comfyui_frontend_version: '>=1.0.0',
    supported_python_version: '>=3.8',
    is_banned: false,
    has_registry_data: true
  },
  repository: 'https://github.com/user/repo',
  has_registry_data: true
}

// Create mock functions
const mockGetPackVersions = vi.fn()
const mockRegistryError = ref<string | null>(null)
let mockInstallPack: MockInstance<
  ReturnType<typeof useComfyManagerStore>['installPack']['call']
>
const mockCheckNodeCompatibility = vi.fn()

// Mock the registry service
vi.mock<unknown>(import('@/services/comfyRegistryService'), () => ({
  useComfyRegistryService: vi.fn(() => ({
    getPackVersions: mockGetPackVersions,
    error: mockRegistryError
  }))
}))

// Mock the conflict detection composable
vi.mock<unknown>(
  import('@/platform/customNodes/manager/composables/useConflictDetection'),

  () => ({
    useConflictDetection: vi.fn(() => ({
      checkNodeCompatibility: mockCheckNodeCompatibility,
      collectSystemEnvironment: vi.fn(),
      systemEnvironment: ref({ comfyui_version: '0.3.10' })
    }))
  })
)

const VERIFIED = enMessages.manager.status.verified

const waitForPromises = async () => {
  await new Promise((resolve) => setTimeout(resolve, 16))
  await nextTick()
}

describe('PackVersionSelectorPopover', () => {
  beforeEach(() => {
    mockRegistryError.value = null
    vi.spyOn(api, 'getSystemStats').mockResolvedValue(
      fromPartial({ system: { os: 'linux', argv: [] }, devices: [] })
    )
    const store = useComfyManagerStore()
    vi.mocked(store.getInstalledPackVersion).mockReturnValue('')
    mockInstallPack = vi.spyOn(store.installPack, 'call')
    mockInstallPack.mockReset().mockResolvedValue(undefined)
    mockCheckNodeCompatibility
      .mockReset()
      .mockReturnValue({ hasConflict: false, conflicts: [] })
    vi.mocked(useComfyManagerStore().isPackInstalled)
      .mockReset()
      .mockReturnValue(false)
  })

  function renderComponent({
    props = {},
    onCancel,
    onSubmit
  }: {
    props?: Record<string, unknown>
    onCancel?: () => void
    onSubmit?: () => void
  } = {}) {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: enMessages }
    })
    const user = userEvent.setup()
    const result = render(PackVersionSelectorPopover, {
      props: {
        nodePack: mockNodePack,
        ...props,
        ...(onCancel ? { onCancel } : {}),
        ...(onSubmit ? { onSubmit } : {})
      },
      global: {
        plugins: [i18n],
        components: { VerifiedIcon }
      }
    })
    return { ...result, user }
  }

  it.for([
    {
      name: 'only Flagged releases',
      versions: [{ version: '1.0.0', status: 'NodeVersionStatusFlagged' }],
      error: null,
      label: 'Latest stable',
      message:
        'This pack has no Active releases. Select a Flagged release to request installation, subject to Manager security settings.'
    },
    {
      name: 'an empty version list',
      versions: [],
      error: null,
      label: 'Latest',
      message: 'This pack has no Active releases.'
    },
    {
      name: 'a failed version lookup',
      versions: null,
      error: 'Failed to get pack versions',
      label: 'Latest',
      message: 'Versions could not be loaded. Close this picker and try again.'
    }
  ] satisfies {
    name: string
    versions: components['schemas']['NodeVersion'][] | null
    error: string | null
    label: string
    message: string
  }[])(
    'disables the Active default with $name while allowing Nightly',
    async ({ versions, error, label, message }) => {
      mockRegistryError.value = error
      mockGetPackVersions.mockResolvedValueOnce(versions)
      const { user } = renderComponent()
      const latest = await screen.findByRole('option', {
        name: label
      })
      expect(latest).toHaveAttribute('aria-disabled', 'true')
      expect(screen.getByText(message)).toBeVisible()
      expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled()
      await user.click(screen.getByRole('option', { name: 'Nightly' }))
      await user.click(screen.getByRole('button', { name: 'Install' }))
      expect(mockInstallPack).toHaveBeenCalledWith(
        expect.objectContaining({
          version: 'nightly',
          selected_version: 'nightly'
        })
      )
    }
  )

  it('allows an explicit Flagged release when neither Latest nor Nightly is available', async () => {
    mockGetPackVersions.mockResolvedValueOnce([
      { version: '1.2.0', status: 'NodeVersionStatusFlagged' }
    ])
    const { user } = renderComponent({
      props: {
        nodePack: { ...mockNodePack, latest_version: undefined, repository: '' }
      }
    })

    expect(
      await screen.findByRole('option', { name: 'Latest stable' })
    ).toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.queryByRole('option', { name: 'Nightly' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled()

    await user.click(screen.getByRole('option', { name: /1\.2\.0/ }))
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Install' }))
    expect(mockInstallPack).toHaveBeenCalledWith(
      expect.objectContaining({ version: '1.2.0', selected_version: '1.2.0' })
    )
  })

  it('fetches versions on mount', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

    renderComponent()
    await waitForPromises()

    expect(mockGetPackVersions).toHaveBeenCalledWith(mockNodePack.id)
  })

  it('shows loading state while fetching versions', async () => {
    mockGetPackVersions.mockImplementationOnce(() => new Promise(() => {}))

    renderComponent()

    expect(screen.getByText('Loading versions...')).toBeInTheDocument()
  })

  it('displays special options and version options in the listbox', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

    renderComponent()
    await waitForPromises()

    expect(screen.getByText(/Latest/)).toBeInTheDocument()
    expect(screen.getByText('Nightly')).toBeInTheDocument()
    expect(screen.getByText('0.9.0')).toBeInTheDocument()
    expect(screen.getByText('0.8.0')).toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: `${VERIFIED} 1.0.0` })
    ).not.toBeInTheDocument()
  })

  it('emits cancel event when cancel button is clicked', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)
    const onCancel = vi.fn()

    const { user } = renderComponent({ onCancel })
    await waitForPromises()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onCancel).toHaveBeenCalledOnce()
  })

  it.for([
    {
      version: '0.9.0',
      label: '0.9.0',
      activeLabel: 'Latest (1.0.0)',
      latestLabels: ['Latest (1.0.0)']
    },
    {
      version: '1.0.0',
      label: 'Latest (1.0.0)',
      activeLabel: 'Latest stable (0.9.0)',
      latestLabels: ['Latest (1.0.0)', 'Latest stable (0.9.0)']
    }
  ])(
    'leaves Flagged version $version unmarked and installable',
    async ({ version, label, activeLabel, latestLabels }) => {
      const versions: components['schemas']['NodeVersion'][] =
        defaultMockVersions.map((item) => ({
          ...item,
          status:
            item.version === version
              ? 'NodeVersionStatusFlagged'
              : 'NodeVersionStatusActive'
        }))
      mockGetPackVersions.mockResolvedValueOnce(versions)
      const { user } = renderComponent({
        props: { nodePack: { ...mockNodePack, latest_version: versions[0] } }
      })

      const option = await screen.findByRole('option', { name: label })
      expect(within(option).queryByRole('img')).not.toBeInTheDocument()
      expect(
        screen
          .getAllByRole('option', { name: /Latest/ })
          .map((item) => item.textContent)
      ).toEqual(latestLabels)
      expect(
        screen.getByRole('option', { name: `${VERIFIED} ${activeLabel}` })
      ).toBeVisible()

      await user.click(option)
      await user.click(screen.getByRole('button', { name: 'Install' }))
      expect(mockInstallPack).toHaveBeenCalledWith(
        expect.objectContaining({ version, selected_version: version })
      )
    }
  )

  it('offers Cancel of the reserved version switch instead of Install', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)
    const store = useComfyManagerStore()
    vi.mocked(store.getReservedAction).mockReturnValue({
      kind: 'install',
      version: '0.9.0'
    })
    vi.mocked(store.getReservedActionLabel).mockReturnValue(
      'Switch to 0.9.0 reserved'
    )
    vi.mocked(store.cancelReservation).mockResolvedValue()
    const onCancel = vi.fn()
    const { user } = renderComponent({ onCancel })
    await waitForPromises()

    expect(screen.getByText('Switch to 0.9.0 reserved')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Install' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Cancel' })
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'Cancel reservation for Test Pack: Switch to 0.9.0 reserved'
      })
    )
    expect(store.cancelReservation).toHaveBeenCalledWith(mockNodePack.id)
    expect(onCancel).not.toHaveBeenCalled()
    expect(mockInstallPack).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(store.cancelReservation).toHaveBeenCalledOnce()
  })

  it('prevents another version install while the pack has a pending task', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)
    vi.mocked(useComfyManagerStore().isPackInstalling).mockReturnValue(true)
    const { user } = renderComponent()
    await user.click(
      await screen.findByRole('option', { name: `${VERIFIED} 0.9.0` })
    )
    const install = screen.getByRole('button', { name: 'Install' })
    expect(install).toBeDisabled()
    await user.click(install)
    expect(mockInstallPack).not.toHaveBeenCalled()
  })

  it.for([
    {
      summary: undefined,
      fetched: 'NodeVersionStatusFlagged',
      latestName: `${VERIFIED} Latest stable (0.9.0)`,
      versionName: 'Latest (1.0.0)'
    },
    {
      summary: 'NodeVersionStatusActive',
      fetched: 'NodeVersionStatusFlagged',
      latestName: `${VERIFIED} Latest stable (0.9.0)`,
      versionName: 'Latest (1.0.0)'
    },
    {
      summary: 'NodeVersionStatusFlagged',
      fetched: 'NodeVersionStatusActive',
      latestName: `${VERIFIED} Latest (1.0.0)`,
      versionName: `${VERIFIED} Latest (1.0.0)`
    }
  ] as const)(
    'uses fetched status $fetched over summary $summary for explicit versions',
    async ({ summary, fetched, latestName, versionName }) => {
      const versions: components['schemas']['NodeVersion'][] = [
        { ...defaultMockVersions[0], status: fetched },
        { version: '0.9.0', status: 'NodeVersionStatusActive' }
      ]
      mockGetPackVersions.mockResolvedValueOnce(versions)
      renderComponent({
        props: {
          nodePack: {
            ...mockNodePack,
            latest_version: { ...mockNodePack.latest_version, status: summary }
          }
        }
      })
      expect(
        await screen.findByRole('option', { name: latestName })
      ).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('option', { name: versionName })).toBeVisible()
    }
  )

  it('pins Latest before Latest stable while keeping Active selected by default', async () => {
    const versions: components['schemas']['NodeVersion'][] = [
      { version: '0.8.0', status: 'NodeVersionStatusActive' },
      { version: '1.1.0', status: 'NodeVersionStatusFlagged' },
      { version: '3.0.0', status: 'NodeVersionStatusBanned' },
      { version: '1.2.0', status: 'NodeVersionStatusFlagged' },
      { version: '0.9.0', status: 'NodeVersionStatusActive' }
    ]
    mockGetPackVersions.mockResolvedValueOnce(versions)
    const { user } = renderComponent()
    const stable = await screen.findByRole('option', {
      name: `${VERIFIED} Latest stable (0.9.0)`
    })
    const latest = screen.getByRole('option', { name: 'Latest (1.2.0)' })
    expect(screen.getAllByRole('option').slice(0, 2)).toEqual([latest, stable])
    expect(stable).toHaveAttribute('aria-selected', 'true')
    expect(latest).toHaveAttribute('aria-selected', 'false')
    expect(
      screen.queryByRole('option', { name: '1.2.0' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: `${VERIFIED} 0.9.0` })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Install' }))
    expect(mockInstallPack).toHaveBeenCalledWith(
      expect.objectContaining({
        version: '0.9.0',
        selected_version: '0.9.0'
      })
    )
  })

  it.for([
    {
      installedVersion: '0.9.0',
      latestInstalled: true,
      selectedLabel: `${VERIFIED} Latest stable (0.9.0)`
    },
    {
      installedVersion: '1.0.0',
      latestInstalled: false,
      selectedLabel: 'Latest (1.0.0)'
    }
  ])(
    'checks Latest against installed Active version, with $installedVersion installed',
    async ({ installedVersion, latestInstalled, selectedLabel }) => {
      mockGetPackVersions.mockResolvedValueOnce([
        { version: '1.0.0', status: 'NodeVersionStatusFlagged' },
        { version: '0.9.0', status: 'NodeVersionStatusActive' }
      ])
      const store = useComfyManagerStore()
      vi.mocked(store.isPackInstalled).mockReturnValue(true)
      vi.mocked(store.getInstalledPackVersion).mockReturnValue(installedVersion)
      renderComponent()

      const latest = await screen.findByRole('option', {
        name: `${VERIFIED} Latest stable (0.9.0)`
      })
      expect(latest).toHaveAttribute('aria-disabled', String(latestInstalled))
      expect(
        screen.getByRole('option', { name: selectedLabel })
      ).toHaveAttribute('aria-selected', 'true')
    }
  )

  it('calls installPack and emits submit when install button is clicked', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)
    const onSubmit = vi.fn()

    const { user } = renderComponent({ onSubmit })
    await waitForPromises()

    // Select version 0.9.0 by clicking its option
    await user.click(screen.getByText('0.9.0'))

    await user.click(screen.getByRole('button', { name: 'Install' }))

    expect(mockInstallPack).toHaveBeenCalledWith(
      expect.objectContaining({
        id: mockNodePack.id,
        repository: mockNodePack.repository,
        version: '0.9.0',
        selected_version: '0.9.0'
      })
    )

    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('does not queue installation without a pack ID', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)
    const { user } = renderComponent({
      props: { nodePack: { ...mockNodePack, id: '' } }
    })
    await waitForPromises()

    const installButton = screen.getByRole('button', { name: 'Install' })
    await user.click(installButton)

    expect(mockInstallPack).not.toHaveBeenCalled()
    expect(installButton).toBeDisabled()
  })

  it('is reactive to nodePack prop changes', async () => {
    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

    const { rerender } = renderComponent()
    await waitForPromises()

    mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

    const newNodePack = { ...mockNodePack, id: 'new-test-pack' }
    await rerender({ nodePack: newNodePack })
    await waitForPromises()

    expect(mockGetPackVersions).toHaveBeenCalledWith(newNodePack.id)
  })

  describe('nodePack.id changes', () => {
    it('re-fetches versions when nodePack.id changes', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      const { rerender } = renderComponent()
      await waitForPromises()

      expect(mockGetPackVersions).toHaveBeenCalledTimes(1)
      expect(mockGetPackVersions).toHaveBeenCalledWith(mockNodePack.id)

      const newVersions = [
        { version: '2.0.0', createdAt: '2023-06-01' },
        { version: '1.9.0', createdAt: '2023-05-01' }
      ]
      mockGetPackVersions.mockResolvedValueOnce(newVersions)

      const newNodePack = {
        ...mockNodePack,
        id: 'different-pack',
        name: 'Different Pack'
      }
      await rerender({ nodePack: newNodePack })
      await waitForPromises()

      expect(mockGetPackVersions).toHaveBeenCalledTimes(2)
      expect(mockGetPackVersions).toHaveBeenLastCalledWith(newNodePack.id)

      expect(screen.getByText('2.0.0')).toBeInTheDocument()
      expect(screen.getByText('1.9.0')).toBeInTheDocument()
    })

    it('does not re-fetch when nodePack changes but id remains the same', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      const { rerender } = renderComponent()
      await waitForPromises()

      expect(mockGetPackVersions).toHaveBeenCalledTimes(1)

      const updatedNodePack = {
        ...mockNodePack,
        name: 'Updated Test Pack',
        description: 'New description'
      }
      await rerender({ nodePack: updatedNodePack })
      await waitForPromises()

      expect(mockGetPackVersions).toHaveBeenCalledTimes(1)
    })

    it('maintains selected version when switching to a new pack', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      const { user, rerender } = renderComponent()
      await waitForPromises()

      await user.click(screen.getByText('0.9.0'))

      expect(
        screen.getByRole('option', { name: `${VERIFIED} 0.9.0` })
      ).toHaveAttribute('aria-selected', 'true')

      const store = useComfyManagerStore()
      vi.mocked(store.isPackInstalled).mockReturnValue(true)
      vi.mocked(store.getInstalledPackVersion).mockReturnValue('3.0.0')
      mockGetPackVersions.mockResolvedValueOnce([
        {
          version: '3.0.0',
          status: 'NodeVersionStatusActive',
          createdAt: '2023-07-01'
        },
        {
          version: '0.9.0',
          status: 'NodeVersionStatusActive',
          createdAt: '2023-04-01'
        }
      ])

      const newNodePack = {
        id: 'another-pack',
        name: 'Another Pack',
        status: 'NodeStatusActive',
        latest_version: { version: '3.0.0' }
      }
      await rerender({ nodePack: newNodePack })
      await waitForPromises()

      expect(
        screen.getByRole('option', { name: `${VERIFIED} 0.9.0` })
      ).toHaveAttribute('aria-selected', 'true')
    })
  })

  describe('Unclaimed GitHub packs handling', () => {
    it('falls back to nightly when no versions exist', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      const packWithRepo = {
        ...mockNodePack,
        latest_version: undefined
      }

      renderComponent({
        props: { nodePack: packWithRepo }
      })
      await waitForPromises()

      expect(screen.getByRole('option', { name: 'Nightly' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })

    it('defaults to nightly when publisher name is "Unclaimed"', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      const unclaimedNodePack = {
        ...mockNodePack,
        publisher: { name: 'Unclaimed' }
      }

      renderComponent({
        props: { nodePack: unclaimedNodePack }
      })
      await waitForPromises()

      expect(screen.getByRole('option', { name: 'Nightly' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })
  })

  describe('version compatibility checking', () => {
    it('shows warning icon for incompatible versions', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      mockCheckNodeCompatibility.mockImplementation((versionData) => {
        if (versionData.supported_os?.includes('linux')) {
          return {
            hasConflict: true,
            conflicts: [
              {
                type: 'os',
                current_value: 'windows',
                required_value: 'linux'
              }
            ]
          }
        }
        return { hasConflict: false, conflicts: [] }
      })

      const nodePackWithCompatibility = {
        ...mockNodePack,
        supported_os: ['linux'],
        supported_accelerators: ['CUDA']
      }

      const { container } = renderComponent({
        props: { nodePack: nodePackWithCompatibility }
      })
      await waitForPromises()

      expect(mockCheckNodeCompatibility).toHaveBeenCalled()

      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access -- icon class query not expressible via ARIA roles
      const warningIcons = container.querySelectorAll(
        '.icon-\\[lucide--triangle-alert\\]'
      )
      expect(warningIcons.length).toBeGreaterThan(0)
    })

    const osConflict = {
      type: 'os',
      current_value: 'darwin',
      required_value: 'linux'
    } as const
    const OS_WARNING =
      'Operating system not supported (current: darwin, required: linux) 0.9.0'

    it.for([
      {
        packStatus: 'NodeStatusActive',
        status: 'NodeVersionStatusActive',
        hasConflict: false,
        conflicts: [],
        name: `${VERIFIED} 0.9.0`
      },
      {
        packStatus: 'NodeStatusActive',
        status: 'NodeVersionStatusActive',
        hasConflict: true,
        conflicts: [osConflict],
        name: OS_WARNING
      },
      {
        packStatus: 'NodeStatusActive',
        status: 'NodeVersionStatusFlagged',
        hasConflict: true,
        conflicts: [osConflict],
        name: OS_WARNING
      },
      {
        packStatus: 'NodeStatusBanned',
        status: 'NodeVersionStatusActive',
        hasConflict: false,
        conflicts: [],
        name: '0.9.0'
      }
    ] as const)(
      'names a $status version of a $packStatus pack with hasConflict $hasConflict "$name"',
      async ({ packStatus, status, hasConflict, conflicts, name }) => {
        mockGetPackVersions.mockResolvedValueOnce([
          defaultMockVersions[0],
          { version: '0.9.0', status }
        ])
        mockCheckNodeCompatibility.mockReturnValue({ hasConflict, conflicts })

        renderComponent({
          props: { nodePack: { ...mockNodePack, status: packStatus } }
        })

        expect(await screen.findByRole('option', { name })).toBeVisible()
      }
    )

    it('shows version conflict warnings for ComfyUI and frontend versions', async () => {
      mockGetPackVersions.mockResolvedValueOnce(defaultMockVersions)

      mockCheckNodeCompatibility.mockImplementation((versionData) => {
        const conflicts = []
        if (versionData.supported_comfyui_version) {
          conflicts.push({
            type: 'comfyui_version',
            current_value: '0.5.0',
            required_value: versionData.supported_comfyui_version
          })
        }
        if (versionData.supported_comfyui_frontend_version) {
          conflicts.push({
            type: 'frontend_version',
            current_value: '1.0.0',
            required_value: versionData.supported_comfyui_frontend_version
          })
        }
        return {
          hasConflict: conflicts.length > 0,
          conflicts
        }
      })

      const nodePackWithVersionRequirements = {
        ...mockNodePack,
        supported_comfyui_version: '>=1.0.0',
        supported_comfyui_frontend_version: '>=2.0.0'
      }

      const { container } = renderComponent({
        props: { nodePack: nodePackWithVersionRequirements }
      })
      await waitForPromises()

      expect(mockCheckNodeCompatibility).toHaveBeenCalled()

      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access -- icon class query not expressible via ARIA roles
      const warningIcons = container.querySelectorAll(
        '.icon-\\[lucide--triangle-alert\\]'
      )
      expect(warningIcons.length).toBeGreaterThan(0)
    })

    it.for([
      { status: 'NodeVersionStatusBanned', type: 'banned' },
      {
        status: 'NodeVersionStatusPending',
        type: 'pending'
      }
    ] as const)(
      'shows $type warnings from version status',
      async ({ status, type }) => {
        const versions: components['schemas']['NodeVersion'][] = [
          { ...defaultMockVersions[0], status }
        ]
        mockGetPackVersions.mockResolvedValueOnce(versions)
        mockCheckNodeCompatibility.mockImplementation(
          (version: components['schemas']['NodeVersion']) => ({
            hasConflict: version.status === status,
            conflicts: [
              { type, current_value: status, required_value: 'active' }
            ]
          })
        )
        renderComponent()
        const latest = await screen.findByRole('option', {
          name: new RegExp(`${type}.*1\\.0\\.0`, 'i')
        })
        expect(
          within(latest).getByRole('img', { name: /banned|pending/i })
        ).toBeVisible()
      }
    )
  })
})
