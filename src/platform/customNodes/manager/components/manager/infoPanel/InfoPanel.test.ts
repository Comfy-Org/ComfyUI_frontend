import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import { useComfyRegistryService } from '@/services/comfyRegistryService'
import { useComfyRegistryStore } from '@/stores/comfyRegistryStore'
import type { components } from '@/types/comfyRegistryTypes'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'

import InfoPanel from './InfoPanel.vue'
import InfoPanelMultiItem from './InfoPanelMultiItem.vue'

vi.mock(import('@/services/comfyRegistryService'), { spy: true })

const pack: components['schemas']['Node'] = {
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
  const flushPromises = () => new Promise((resolve) => setTimeout(resolve))

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((settle) => {
      resolve = settle
    })
    return { promise, resolve }
  }
  const getPackByVersion =
    vi.fn<ReturnType<typeof useComfyRegistryService>['getPackByVersion']>()

  beforeEach(() => {
    vi.mocked(useComfyRegistryService).mockReturnValue({
      ...useComfyRegistryService(),
      getPackByVersion
    })
    const registry = useComfyRegistryStore()
    vi.spyOn(registry.getNodeDefs, 'call').mockResolvedValue({
      comfy_nodes: []
    })
    vi.spyOn(registry.getPacksByIds, 'call').mockResolvedValue([])
  })

  function renderPanel(nodePack: components['schemas']['Node']) {
    return render(InfoPanel, {
      props: { nodePack },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
      }
    })
  }

  it('shows the verified icon when the registry marks the installed version Active', async () => {
    useComfyManagerStore().installedPacks = {
      'test-pack': { ver: '1.0.0', cnr_id: 'test-pack', enabled: true }
    }
    getPackByVersion.mockResolvedValue({
      version: '1.0.0',
      status: 'NodeVersionStatusActive'
    })

    renderPanel({
      id: 'test-pack',
      status: 'NodeStatusActive',
      latest_version: { version: '1.1.0', status: 'NodeVersionStatusFlagged' }
    })

    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
  })

  it('shows no verified icon when the installed version is Flagged', async () => {
    useComfyManagerStore().installedPacks = {
      'test-pack': { ver: '1.0.0', cnr_id: 'test-pack', enabled: true }
    }
    getPackByVersion.mockResolvedValue({
      version: '1.0.0',
      status: 'NodeVersionStatusFlagged'
    })

    renderPanel({
      id: 'test-pack',
      status: 'NodeStatusActive',
      latest_version: { version: '1.1.0', status: 'NodeVersionStatusActive' }
    })
    await flushPromises()

    expect(
      screen.getByText(en.manager.status.active, { exact: true })
    ).toBeVisible()
    expect(
      screen.queryByRole('img', { name: VERIFIED })
    ).not.toBeInTheDocument()
  })

  it('shows the verified icon from the latest version of a pack that is not installed', async () => {
    renderPanel({
      id: 'test-pack',
      status: 'NodeStatusActive',
      latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' }
    })

    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
  })

  it('shows no verified icon for an Active version that conflicts here', async () => {
    useComfyManagerStore().installedPacks = {
      'test-pack': { ver: '1.0.0', cnr_id: 'test-pack', enabled: true }
    }
    useConflictDetectionStore().setConflictedPackages([
      {
        package_id: 'test-pack',
        package_name: 'Test pack',
        has_conflict: true,
        is_compatible: false,
        conflicts: [
          { type: 'os', current_value: 'darwin', required_value: 'linux' }
        ]
      }
    ])

    renderPanel({
      id: 'test-pack',
      status: 'NodeStatusActive',
      latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' }
    })
    await flushPromises()

    expect(
      screen.getByText(en.manager.status.conflicting, { exact: true })
    ).toBeVisible()
    expect(
      screen.queryByRole('img', { name: VERIFIED })
    ).not.toBeInTheDocument()
  })

  it('hides the verified icon until the newly selected pack version status arrives', async () => {
    useComfyManagerStore().installedPacks = {
      'pack-a': { ver: '1.0.0', cnr_id: 'pack-a', enabled: true },
      'pack-b': { ver: '1.0.0', cnr_id: 'pack-b', enabled: true }
    }
    const packBVersion = deferred<components['schemas']['NodeVersion']>()
    getPackByVersion
      .mockResolvedValueOnce({
        version: '1.0.0',
        status: 'NodeVersionStatusActive'
      })
      .mockReturnValueOnce(packBVersion.promise)
    const latest_version = {
      version: '2.0.0',
      status: 'NodeVersionStatusFlagged'
    } as const
    const { rerender } = renderPanel({ id: 'pack-a', latest_version })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()

    await rerender({ nodePack: { id: 'pack-b', latest_version } })

    expect(
      screen.queryByRole('img', { name: VERIFIED })
    ).not.toBeInTheDocument()
    packBVersion.resolve({
      version: '1.0.0',
      status: 'NodeVersionStatusActive'
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()
  })

  it('hides the verified icon until a newly installed version status arrives', async () => {
    const manager = useComfyManagerStore()
    manager.installedPacks = {
      'test-pack': { ver: '1.0.0', cnr_id: 'test-pack', enabled: true }
    }
    const installedVersion = deferred<components['schemas']['NodeVersion']>()
    getPackByVersion
      .mockResolvedValueOnce({
        version: '1.0.0',
        status: 'NodeVersionStatusActive'
      })
      .mockReturnValueOnce(installedVersion.promise)
    renderPanel({
      id: 'test-pack',
      latest_version: { version: '2.0.0', status: 'NodeVersionStatusFlagged' }
    })
    expect(await screen.findByRole('img', { name: VERIFIED })).toBeVisible()

    manager.installedPacks = {
      'test-pack': { ver: '1.1.0', cnr_id: 'test-pack', enabled: true }
    }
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
