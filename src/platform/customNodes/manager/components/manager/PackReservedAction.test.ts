import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import type { components } from '@/types/comfyRegistryTypes'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'

import PackReservedAction from './PackReservedAction.vue'

type NodePack = components['schemas']['Node']

function renderReservedAction(nodePacks: NodePack[], summarize = false) {
  return render(PackReservedAction, {
    props: { nodePacks, summarize },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })]
    }
  })
}

it('names the reserved action of one pack and cancels it', async () => {
  const manager = useComfyManagerStore()
  vi.mocked(manager.getReservedActionLabel).mockImplementation((id) =>
    id === 'sample-pack' ? 'Uninstall reserved' : undefined
  )
  let finishCancel = () => {}
  vi.mocked(manager.cancelReservation).mockImplementation(
    () => new Promise((resolve) => (finishCancel = resolve))
  )
  renderReservedAction([{ id: 'sample-pack', name: 'Sample Pack' }])
  const cancel = screen.getByRole('button', {
    name: 'Cancel reservation for Sample Pack: Uninstall reserved'
  })

  expect(screen.getByText('Uninstall reserved')).toBeInTheDocument()
  await userEvent.click(cancel)

  expect(manager.cancelReservation).toHaveBeenCalledExactlyOnceWith(
    'sample-pack'
  )
  expect(cancel).toBeDisabled()
  finishCancel()
  await vi.waitFor(() => expect(cancel).toBeEnabled())
})

it('cancels several reserved packs one after another', async () => {
  const manager = useComfyManagerStore()
  const finishCancel: Array<() => void> = []
  vi.mocked(manager.cancelReservation).mockImplementation(
    () => new Promise((resolve) => finishCancel.push(resolve))
  )
  renderReservedAction([{ id: 'pack-a' }, { id: 'pack-b' }])

  expect(screen.getByText('2 node packs reserved')).toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', {
      name: 'Cancel the reservations of 2 node packs'
    })
  )

  expect(manager.cancelReservation).toHaveBeenCalledExactlyOnceWith('pack-a')
  finishCancel[0]()
  await vi.waitFor(() =>
    expect(manager.cancelReservation).toHaveBeenLastCalledWith('pack-b')
  )
  expect(manager.cancelReservation).toHaveBeenCalledTimes(2)
})

it('counts a single pack when asked to summarize', () => {
  renderReservedAction([{ id: 'pack-a' }], true)

  expect(screen.getByText('1 node pack reserved')).toBeInTheDocument()
  expect(
    screen.getByRole('button', {
      name: 'Cancel the reservation of 1 node pack'
    })
  ).toBeVisible()
})
