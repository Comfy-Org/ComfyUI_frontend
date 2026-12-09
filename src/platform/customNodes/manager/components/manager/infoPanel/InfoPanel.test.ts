import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import { useComfyRegistryStore } from '@/stores/comfyRegistryStore'
import type { components } from '@/types/comfyRegistryTypes'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'

import InfoPanel from './InfoPanel.vue'
import InfoPanelMultiItem from './InfoPanelMultiItem.vue'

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
