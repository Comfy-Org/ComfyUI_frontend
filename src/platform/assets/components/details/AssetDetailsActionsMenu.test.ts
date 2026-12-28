import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import en from '@/locales/en/main.json'
import AssetDetailsActionsMenu from '@/platform/assets/components/details/AssetDetailsActionsMenu.vue'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import type { useAssetEditorActions } from '@/platform/assets/integration/assetEditorActions'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

const canvas = vi.hoisted(() => ({ editable: true, loaderSelected: false }))

vi.mock(import('@/platform/assets/integration/assetEditorActions'), () => ({
  useAssetEditorActions: () =>
    fromPartial<ReturnType<typeof useAssetEditorActions>>({
      canEditCanvas: () => canvas.editable,
      findSelectedLoader: () =>
        canvas.loaderSelected ? fromPartial<LGraphNode>({}) : undefined,
    }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en },
})

function asset(name: string, tags = ['output']): AssetItem {
  return {
    id: name,
    name,
    tags,
    created_at: '2026-01-01T00:00:00',
    updated_at: '2026-01-01T00:00:00',
  }
}

async function openMenu(
  open: AssetItem,
  { canDelete = true, hasWorkflow = true } = {},
) {
  const onDelete = vi.fn()
  const onLeave = vi.fn()
  const onOpenWorkflow = vi.fn()
  render(AssetDetailsActionsMenu, {
    props: {
      asset: open,
      canDelete,
      hasWorkflow,
      onDelete,
      onLeave,
      onOpenWorkflow,
    },
    global: { plugins: [i18n] },
  })
  await userEvent.click(screen.getByRole('button', { name: 'More options' }))
  return { onDelete, onLeave, onOpenWorkflow }
}

function itemNames() {
  return screen.getAllByRole('menuitem').map((item) => item.textContent.trim())
}

function entries() {
  return [
    ...screen
      .getByRole('menu')
      .querySelectorAll('[role=menuitem], [role=separator]'),
  ].map((entry) =>
    entry.getAttribute('role') === 'separator'
      ? '---'
      : entry.textContent.trim(),
  )
}

describe('AssetDetailsActionsMenu', () => {
  const actions = useMediaAssetActions()

  beforeEach(() => {
    Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: false })
    canvas.editable = true
    canvas.loaderSelected = false
    vi.mocked(actions.addWorkflow).mockResolvedValue(true)
    vi.mocked(actions.addToSelectedNode).mockReturnValue(true)
  })

  it('offers every action for a generated image', async () => {
    await openMenu(asset('photo.png'))

    expect(itemNames()).toEqual([
      'Download',
      'Insert into workflow',
      'Open as workflow in new tab',
      'Export workflow',
      'Copy file name',
      'Delete',
    ])
  })

  it('leaves out insert for a type with no loader node, and delete when it is not allowed', async () => {
    await openMenu(asset('model.glb'), { canDelete: false })

    expect(itemNames()).toEqual([
      'Download',
      'Open as workflow in new tab',
      'Export workflow',
      'Copy file name',
    ])
  })

  it('leaves out the workflow actions for an asset that carries none', async () => {
    await openMenu(asset('photo.jpg', ['input']), { hasWorkflow: false })

    expect(itemNames()).not.toContain('Open as workflow in new tab')
    expect(itemNames()).not.toContain('Export workflow')
  })

  describe('with the lineage panel on', () => {
    beforeEach(() => {
      Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: true })
    })

    it.for([
      { file: 'an uploaded PNG', tags: ['input'] },
      { file: 'a generated image', tags: ['output'] },
    ])('puts the workflow actions first for $file', async ({ tags }) => {
      await openMenu(asset('photo.png', tags))

      expect(entries()).toEqual([
        'Open as workflow in new tab',
        'Insert into workflow',
        '---',
        'Copy file name',
        'Export workflow',
        'Download',
        '---',
        'Delete',
      ])
    })

    it('starts at the file actions when nothing opens or inserts it', async () => {
      await openMenu(asset('model.glb'), {
        canDelete: false,
        hasWorkflow: false,
      })

      expect(entries()).toEqual(['Copy file name', 'Download'])
    })
  })

  it('downloads the asset and stays open', async () => {
    const open = asset('photo.png')
    const { onLeave } = await openMenu(open)

    await userEvent.click(screen.getByRole('menuitem', { name: 'Download' }))

    expect(actions.downloadAssets).toHaveBeenCalledWith([open])
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('asks to open the workflow', async () => {
    const { onOpenWorkflow } = await openMenu(asset('photo.png'))

    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Open as workflow in new tab' }),
    )

    expect(onOpenWorkflow).toHaveBeenCalledOnce()
  })

  it('copies the file name', async () => {
    const open = asset('photo.png')
    await openMenu(open)

    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Copy file name' }),
    )

    expect(actions.copyFileName).toHaveBeenCalledWith(open)
  })

  it('asks its owner to delete, without deleting itself', async () => {
    const open = asset('photo.png')
    const { onDelete } = await openMenu(open)

    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))

    expect(onDelete).toHaveBeenCalledWith(open)
    expect(actions.deleteAssets).not.toHaveBeenCalled()
  })

  describe('insert into workflow', () => {
    async function openInsert(open: AssetItem) {
      const handlers = await openMenu(open)
      await userEvent.click(
        screen.getByRole('menuitem', { name: 'Insert into workflow' }),
      )
      return handlers
    }

    it.for([
      { outcome: 'leaves once the node is added', added: true, leaves: 1 },
      { outcome: 'stays open when no node was added', added: false, leaves: 0 },
    ])(
      'adds a new loader node named after the file type and $outcome',
      async ({ added, leaves }) => {
        vi.mocked(actions.addWorkflow).mockResolvedValue(added)
        const open = asset('clip.mp4')
        const { onLeave } = await openInsert(open)

        await userEvent.click(
          await screen.findByRole('menuitem', {
            name: 'As a new LoadVideo node',
          }),
        )

        expect(actions.addWorkflow).toHaveBeenCalledWith(open)
        await vi.waitFor(() => expect(onLeave).toHaveBeenCalledTimes(leaves))
      },
    )

    it('cannot add a node while the canvas cannot be edited', async () => {
      canvas.editable = false
      await openInsert(asset('clip.mp4'))

      expect(
        await screen.findByRole('menuitem', {
          name: 'As a new LoadVideo node',
        }),
      ).toHaveAttribute('aria-disabled', 'true')
    })

    it('adds nothing when the canvas stops being editable after the submenu opened', async () => {
      const { onLeave } = await openInsert(asset('clip.mp4'))
      const item = await screen.findByRole('menuitem', {
        name: 'As a new LoadVideo node',
      })
      canvas.editable = false

      await userEvent.click(item)

      expect(actions.addWorkflow).not.toHaveBeenCalled()
      expect(onLeave).not.toHaveBeenCalled()
    })

    it('cannot target a node while no matching loader is selected', async () => {
      await openInsert(asset('photo.png'))

      expect(
        await screen.findByRole('menuitem', { name: 'Into the selected node' }),
      ).toHaveAttribute('aria-disabled', 'true')
    })

    it.for([
      { outcome: 'leaves once a node took it', took: true, leaves: 1 },
      { outcome: 'stays open when no node took it', took: false, leaves: 0 },
    ])(
      'puts the file on the selected loader node and $outcome',
      async ({ took, leaves }) => {
        vi.mocked(actions.addToSelectedNode).mockReturnValue(took)
        canvas.loaderSelected = true
        const open = asset('photo.png')
        const { onLeave } = await openInsert(open)

        await userEvent.click(
          await screen.findByRole('menuitem', {
            name: 'Into the selected node',
          }),
        )

        expect(actions.addToSelectedNode).toHaveBeenCalledWith(open)
        await vi.waitFor(() => expect(onLeave).toHaveBeenCalledTimes(leaves))
      },
    )
  })
})
