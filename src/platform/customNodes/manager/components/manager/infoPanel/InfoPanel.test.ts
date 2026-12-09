import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import { api } from '@/scripts/api'
import { useComfyRegistryService } from '@/services/comfyRegistryService'
import { useComfyRegistryStore } from '@/stores/comfyRegistryStore'
import type { SystemStats } from '@/types'
import type { components } from '@/types/comfyRegistryTypes'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'
import type { ConflictDetectionResult } from '@/platform/customNodes/manager/types/conflictDetectionTypes'

import InfoPanel from './InfoPanel.vue'
import InfoPanelMultiItem from './InfoPanelMultiItem.vue'

vi.mock(import('@/services/comfyRegistryService'), async () => {
  const { ref } = await import('vue')
  const service: ReturnType<typeof useComfyRegistryService> = {
    isLoading: ref(false),
    error: ref<string | null>(null),
    listAllPacks: async () => null,
    search: async () => null,
    getPackById: async () => null,
    getPackVersions: async () => null,
    getPackByVersion: vi.fn(async () => null),
    getPublisherById: async () => null,
    listPacksForPublisher: async () => null,
    getNodeDefs: async () => null,
    postPackReview: async () => null,
    inferPackFromNodeName: async () => null,
    getBulkNodeVersions: async () => null
  }
  return { useComfyRegistryService: vi.fn(() => service) }
})

type NodePack = components['schemas']['Node']
type NodeVersion = components['schemas']['NodeVersion']

const pack: NodePack = {
  id: 'failed-pack',
  name: 'Failed pack',
  status: 'NodeStatusActive',
  latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' }
}

it('keeps update options available when the latest Active version is installed', () => {
  const manager = useComfyManagerStore()
  vi.mocked(manager.isPackInstalled).mockReturnValue(true)
  vi.mocked(manager.isPackEnabled).mockReturnValue(true)
  vi.mocked(manager.isPackInstalling).mockReturnValue(false)
  vi.mocked(manager.getInstalledPackVersion).mockReturnValue('1.0.0')
  vi.spyOn(useComfyRegistryStore().getNodeDefs, 'call').mockResolvedValue({
    comfy_nodes: []
  })

  render(InfoPanel, {
    props: { nodePack: pack },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
    }
  })

  expect(screen.getByRole('button', { name: 'Update options' })).toBeEnabled()
})

it.for([
  { name: 'single selection', component: InfoPanel, props: { nodePack: pack } },
  {
    name: 'multiple selection',
    component: InfoPanelMultiItem,
    props: { nodePacks: [pack, { ...pack, id: 'other-pack' }] }
  }
])(
  'preserves import failure status for $name',
  async ({ component, props }) => {
    const manager = useComfyManagerStore()
    vi.mocked(manager.isPackInstalled).mockReturnValue(true)
    vi.mocked(manager.getInstalledPackVersion).mockReturnValue('1.0.0')
    vi.spyOn(useComfyRegistryStore().getNodeDefs, 'call').mockResolvedValue({
      comfy_nodes: []
    })
    useConflictDetectionStore().setConflictedPackages([
      {
        package_id: 'failed-pack',
        package_name: 'Failed pack',
        has_conflict: true,
        is_compatible: false,
        conflicts: [
          {
            type: 'import_failed',
            current_value: 'failed',
            required_value: 'loaded'
          }
        ]
      }
    ])

    render(component, {
      props,
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
      }
    })

    expect(
      await screen.findByText(en.manager.status.importFailed)
    ).toBeVisible()
    useConflictDetectionStore().clearConflicts()
    await nextTick()
    expect(
      screen.queryByText(en.manager.status.importFailed)
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(en.manager.status.active, { exact: true })
    ).toBeVisible()
  }
)

describe('verified icon', () => {
  const VERIFIED = en.manager.status.verified

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((settle) => {
      resolve = settle
    })
    return { promise, resolve }
  }

  function installPacks(versions: Record<string, string>) {
    useComfyManagerStore().installedPacks = Object.fromEntries(
      Object.entries(versions).map(([id, ver]) => [
        id,
        { ver, cnr_id: id, enabled: true }
      ])
    )
  }

  function conflictReport(
    conflict: ConflictDetectionResult['conflicts'][number]
  ): ConflictDetectionResult {
    return {
      package_id: 'test-pack',
      package_name: 'Test pack',
      has_conflict: true,
      is_compatible: false,
      conflicts: [conflict]
    }
  }

  beforeEach(() => {
    vi.spyOn(api, 'getSystemStats').mockResolvedValue(
      fromPartial({
        system: { comfyui_version: '0.3.10', os: 'linux', argv: [] },
        devices: []
      })
    )
    const registry = useComfyRegistryStore()
    vi.spyOn(registry.getNodeDefs, 'call').mockResolvedValue({
      comfy_nodes: []
    })
    vi.spyOn(registry.getPacksByIds, 'call').mockResolvedValue([])
  })

  function renderPanel(nodePack: NodePack) {
    return render(InfoPanel, {
      props: { nodePack },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
      }
    })
  }

  it.for<{
    name: string
    installed: Record<string, string>
    latest: NodeVersion
  }>([
    {
      name: 'the installed version is Active while the latest is Flagged',
      installed: { 'test-pack': '1.0.0' },
      latest: { version: '1.1.0', status: 'NodeVersionStatusFlagged' }
    },
    {
      name: 'the latest version of a pack that is not installed is Active',
      installed: {},
      latest: { version: '1.0.0', status: 'NodeVersionStatusActive' }
    }
  ])(
    'shows the verified icon beside an Active badge when $name',
    async ({ installed, latest }) => {
      installPacks(installed)
      vi.mocked(useComfyRegistryService().getPackByVersion).mockResolvedValue({
        version: '1.0.0',
        status: 'NodeVersionStatusActive',
        supported_os: ['Linux']
      })

      renderPanel({
        id: 'test-pack',
        status: 'NodeStatusActive',
        latest_version: latest
      })

      expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
      expect(
        screen.getByText(en.manager.status.active, { exact: true })
      ).toBeVisible()
    }
  )

  it.for<{
    name: string
    packStatus: NodePack['status']
    installed: Record<string, string>
    reported: ConflictDetectionResult[]
    lookup: () => Promise<NodeVersion | null>
    badge: string
    devices: SystemStats['devices']
    settled: 0 | 1
  }>([
    {
      name: 'an uninstalled Active version excludes the running OS',
      packStatus: 'NodeStatusActive',
      installed: {},
      reported: [],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusActive',
        supported_os: ['Windows']
      }),
      badge: en.manager.status.active,
      devices: [],
      settled: 1
    },
    {
      name: 'an uninstalled Active version requires a newer ComfyUI than the running backend',
      packStatus: 'NodeStatusActive',
      installed: {},
      reported: [],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusActive',
        supported_comfyui_version: '>=99.0.0'
      }),
      badge: en.manager.status.active,
      devices: [],
      settled: 1
    },
    {
      name: 'the backend runs on an Intel xpu device and an uninstalled Active version requires CPU',
      packStatus: 'NodeStatusActive',
      installed: {},
      reported: [],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusActive',
        supported_accelerators: ['CPU']
      }),
      badge: en.manager.status.active,
      devices: [fromPartial<SystemStats['devices'][number]>({ type: 'xpu' })],
      settled: 1
    },
    {
      name: 'the installed version needs a newer frontend and no conflict analysis ran since the install',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': '1.0.0' },
      reported: [],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusActive',
        supported_comfyui_frontend_version: '>=999.0.0'
      }),
      badge: en.manager.status.active,
      devices: [],
      settled: 1
    },
    {
      name: 'the pack failed to import',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': '1.0.0' },
      reported: [
        conflictReport({
          type: 'import_failed',
          current_value: 'failed',
          required_value: 'loaded'
        })
      ],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusActive'
      }),
      badge: en.manager.status.importFailed,
      devices: [],
      settled: 1
    },
    {
      name: 'a conflict is already reported for the pack',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': '1.0.0' },
      reported: [
        conflictReport({
          type: 'os',
          current_value: 'darwin',
          required_value: 'linux'
        })
      ],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusActive'
      }),
      badge: en.manager.status.conflicting,
      devices: [],
      settled: 1
    },
    {
      name: 'the installed version is Flagged',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': '1.0.0' },
      reported: [],
      lookup: async () => ({
        version: '1.0.0',
        status: 'NodeVersionStatusFlagged'
      }),
      badge: en.manager.status.active,
      devices: [],
      settled: 1
    },
    {
      name: 'the version lookup returns nothing',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': '1.0.0' },
      reported: [],
      lookup: async () => null,
      badge: en.manager.status.active,
      devices: [],
      settled: 1
    },
    {
      name: 'the version record has not arrived',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': '1.0.0' },
      reported: [],
      lookup: () => new Promise<NodeVersion | null>(() => {}),
      badge: en.manager.status.active,
      devices: [],
      settled: 0
    }
  ])(
    'shows no verified icon when $name',
    async ({
      packStatus,
      installed,
      reported,
      lookup,
      badge,
      devices,
      settled
    }) => {
      vi.spyOn(api, 'getSystemStats').mockResolvedValue(
        fromPartial({
          system: { comfyui_version: '0.3.10', os: 'linux', argv: [] },
          devices
        })
      )
      installPacks(installed)
      useConflictDetectionStore().setConflictedPackages(reported)
      vi.mocked(useComfyRegistryService().getPackByVersion).mockImplementation(
        lookup
      )
      const versionLookup = vi.spyOn(
        useComfyRegistryStore().getPackByVersion,
        'call'
      )

      renderPanel({
        id: 'test-pack',
        status: packStatus,
        latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' }
      })
      await vi.waitFor(() => expect(versionLookup).toHaveResolvedTimes(settled))
      await nextTick()

      expect(screen.getByText(badge, { exact: true })).toBeVisible()
      expect(
        screen.queryByRole('img', { name: VERIFIED })
      ).not.toBeInTheDocument()
    }
  )

  it.for<{
    name: string
    packStatus: NodePack['status']
    installed: Record<string, string>
    latest: NodeVersion | undefined
    badge: string
  }>([
    {
      name: 'a nightly install',
      packStatus: 'NodeStatusActive',
      installed: { 'test-pack': 'a1b2c3d' },
      latest: { version: '1.0.0', status: 'NodeVersionStatusActive' },
      badge: en.manager.status.active
    },
    {
      name: 'a banned pack',
      packStatus: 'NodeStatusBanned',
      installed: { 'test-pack': '1.0.0' },
      latest: { version: '1.0.0', status: 'NodeVersionStatusActive' },
      badge: en.manager.status.banned
    },
    {
      name: 'a deleted pack',
      packStatus: 'NodeStatusDeleted',
      installed: {},
      latest: { version: '1.0.0', status: 'NodeVersionStatusActive' },
      badge: en.manager.status.deleted
    },
    {
      name: 'a pack the registry does not know',
      packStatus: undefined,
      installed: { 'test-pack': '1.0.0' },
      latest: undefined,
      badge: en.manager.status.unknown
    },
    {
      name: 'a pack with no shown version',
      packStatus: 'NodeStatusActive',
      installed: {},
      latest: undefined,
      badge: en.manager.status.active
    }
  ])(
    'sends no version lookup for $name',
    async ({ packStatus, installed, latest, badge }) => {
      installPacks(installed)

      renderPanel({
        id: 'test-pack',
        status: packStatus,
        latest_version: latest
      })
      expect(await screen.findByText(en.manager.noNodesFound)).toBeVisible()

      expect(useComfyRegistryService().getPackByVersion).not.toHaveBeenCalled()
      expect(screen.getByText(badge, { exact: true })).toBeVisible()
      expect(
        screen.queryByRole('img', { name: VERIFIED })
      ).not.toBeInTheDocument()
    }
  )

  it('hides the verified icon until the newly selected pack version record arrives', async () => {
    installPacks({ 'pack-a': '1.0.0', 'pack-b': '1.0.0' })
    const packBVersion = deferred<NodeVersion>()
    vi.mocked(useComfyRegistryService().getPackByVersion)
      .mockResolvedValueOnce({
        version: '1.0.0',
        status: 'NodeVersionStatusActive'
      })
      .mockReturnValueOnce(packBVersion.promise)
    const latest_version = {
      version: '2.0.0',
      status: 'NodeVersionStatusFlagged'
    } as const
    const { rerender } = renderPanel({
      id: 'pack-a',
      status: 'NodeStatusActive',
      latest_version
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()

    await rerender({
      nodePack: { id: 'pack-b', status: 'NodeStatusActive', latest_version }
    })

    expect(
      screen.queryByRole('img', { name: VERIFIED })
    ).not.toBeInTheDocument()
    packBVersion.resolve({
      version: '1.0.0',
      status: 'NodeVersionStatusActive'
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
  })

  it('looks a version up again when it is shown again after a failed lookup', async () => {
    installPacks({ 'pack-a': '1.0.0', 'pack-b': '1.0.0' })
    const activeVersion = {
      version: '1.0.0',
      status: 'NodeVersionStatusActive'
    } as const
    const getPackByVersion = vi.mocked(
      useComfyRegistryService().getPackByVersion
    )
    getPackByVersion
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(activeVersion)
      .mockResolvedValueOnce(activeVersion)
    const latest_version = activeVersion
    const packA: NodePack = {
      id: 'pack-a',
      status: 'NodeStatusActive',
      latest_version
    }
    const versionLookup = vi.spyOn(
      useComfyRegistryStore().getPackByVersion,
      'call'
    )
    const { rerender } = renderPanel(packA)
    await vi.waitFor(() => expect(versionLookup).toHaveResolvedTimes(1))
    await nextTick()
    expect(
      screen.queryByRole('img', { name: VERIFIED })
    ).not.toBeInTheDocument()

    await rerender({
      nodePack: { id: 'pack-b', status: 'NodeStatusActive', latest_version }
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
    await rerender({ nodePack: packA })

    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
    expect(
      getPackByVersion.mock.calls.map(
        ([nodeId, versionId]) => `${nodeId}@${versionId}`
      )
    ).toEqual(['pack-a@1.0.0', 'pack-b@1.0.0', 'pack-a@1.0.0'])
  })

  it('reuses the version record when a pack is shown again', async () => {
    installPacks({ 'pack-a': '1.0.0', 'pack-b': '1.0.0' })
    const latest_version = {
      version: '1.0.0',
      status: 'NodeVersionStatusActive'
    } as const
    const getPackByVersion = vi.mocked(
      useComfyRegistryService().getPackByVersion
    )
    getPackByVersion.mockResolvedValue(latest_version)
    const packA: NodePack = {
      id: 'pack-a',
      status: 'NodeStatusActive',
      latest_version
    }
    const { rerender } = renderPanel(packA)
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()

    await rerender({
      nodePack: { id: 'pack-b', status: 'NodeStatusActive', latest_version }
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
    await rerender({ nodePack: packA })

    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
    expect(
      getPackByVersion.mock.calls.map(
        ([nodeId, versionId]) => `${nodeId}@${versionId}`
      )
    ).toEqual(['pack-a@1.0.0', 'pack-b@1.0.0'])
  })

  it('hides the verified icon until a newly installed version record arrives', async () => {
    installPacks({ 'test-pack': '1.0.0' })
    const installedVersion = deferred<NodeVersion>()
    vi.mocked(useComfyRegistryService().getPackByVersion)
      .mockResolvedValueOnce({
        version: '1.0.0',
        status: 'NodeVersionStatusActive'
      })
      .mockReturnValueOnce(installedVersion.promise)
    renderPanel({
      id: 'test-pack',
      status: 'NodeStatusActive',
      latest_version: { version: '2.0.0', status: 'NodeVersionStatusFlagged' }
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()

    installPacks({ 'test-pack': '1.1.0' })
    await nextTick()

    expect(
      screen.queryByRole('img', { name: VERIFIED })
    ).not.toBeInTheDocument()
    installedVersion.resolve({
      version: '1.1.0',
      status: 'NodeVersionStatusActive'
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
  })
})

describe('multiple selection compatibility', () => {
  it.for([
    { device: 'cpu', badge: en.manager.status.active },
    { device: 'xpu', badge: en.manager.status.conflicting }
  ])(
    'shows $badge for uninstalled CPU-only Active packs on a $device backend',
    async ({ device, badge }) => {
      vi.spyOn(api, 'getSystemStats').mockResolvedValue(
        fromPartial({
          system: { comfyui_version: '0.3.10', os: 'linux', argv: [] },
          devices: [{ type: device }]
        })
      )
      vi.spyOn(useComfyRegistryStore().getNodeDefs, 'call').mockResolvedValue({
        comfy_nodes: []
      })
      const cpuOnly: NodePack = {
        ...pack,
        supported_accelerators: ['CPU']
      }

      render(InfoPanelMultiItem, {
        props: { nodePacks: [cpuOnly, { ...cpuOnly, id: 'other-pack' }] },
        global: {
          plugins: [
            createI18n({ legacy: false, locale: 'en', messages: { en } })
          ]
        }
      })
      expect(await screen.findByText(badge, { exact: true })).toBeVisible()
    }
  )
})

it('offers only Cancel for a reserved pack and locks its enable switch', async () => {
  const manager = useComfyManagerStore()
  vi.mocked(manager.isPackInstalled).mockReturnValue(true)
  vi.mocked(manager.isPackEnabled).mockReturnValue(true)
  vi.mocked(manager.getInstalledPackVersion).mockReturnValue('1.0.0')
  vi.mocked(manager.getReservedAction).mockReturnValue({
    kind: 'uninstall',
    version: null
  })
  vi.mocked(manager.getReservedActionLabel).mockReturnValue(
    'Uninstall reserved'
  )
  vi.mocked(manager.cancelReservation).mockResolvedValue()
  vi.spyOn(useComfyRegistryStore().getNodeDefs, 'call').mockResolvedValue({
    comfy_nodes: []
  })
  render(InfoPanel, {
    props: { nodePack: pack },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
    }
  })

  expect(screen.getByText('Uninstall reserved')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: en.manager.uninstall })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Update options' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('switch', { name: en.g.enableOrDisablePack })
  ).toBeDisabled()
  await userEvent.click(
    screen.getByRole('button', {
      name: 'Cancel reservation for Failed pack: Uninstall reserved'
    })
  )
  expect(manager.cancelReservation).toHaveBeenCalledWith('failed-pack')
})

function renderSelection(reserved: string[]) {
  const manager = useComfyManagerStore()
  vi.mocked(manager.isPackInstalled).mockReturnValue(false)
  vi.mocked(manager.getReservedAction).mockImplementation((id) =>
    id && reserved.includes(id) ? { kind: 'install', version: null } : undefined
  )
  vi.mocked(manager.cancelReservation).mockResolvedValue()
  const install = vi.spyOn(manager.installPack, 'call').mockResolvedValue()
  vi.spyOn(useComfyRegistryStore().getNodeDefs, 'call').mockResolvedValue({
    comfy_nodes: []
  })
  render(InfoPanelMultiItem, {
    props: { nodePacks: [pack, { ...pack, id: 'other-pack' }] },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
    }
  })
  return { manager, install }
}

it('shows no reservation for a selection without reserved packs', () => {
  renderSelection([])

  expect(screen.queryByText(/reserved/)).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /^Cancel/ })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Install Selected' })).toBeVisible()
})

it('offers only Cancel when every selected pack is reserved', async () => {
  const { manager } = renderSelection(['failed-pack', 'other-pack'])

  expect(screen.getByText('2 node packs reserved')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /install/i })
  ).not.toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', {
      name: 'Cancel the reservations of 2 node packs'
    })
  )
  expect(vi.mocked(manager.cancelReservation).mock.calls).toEqual([
    ['failed-pack'],
    ['other-pack']
  ])
})

it('shows the reserved part of a selection and installs only the rest', async () => {
  const { manager, install } = renderSelection(['failed-pack'])

  expect(screen.getByText('1 node pack reserved')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Install' }))
  expect(install).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'other-pack' })
  )

  await userEvent.click(
    screen.getByRole('button', {
      name: 'Cancel the reservation of 1 node pack'
    })
  )
  expect(manager.cancelReservation).toHaveBeenCalledExactlyOnceWith(
    'failed-pack'
  )
})
