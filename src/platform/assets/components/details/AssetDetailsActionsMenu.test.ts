import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import AssetDetailsActionsMenu from '@/platform/assets/components/details/AssetDetailsActionsMenu.vue'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import type { useAssetEditorActions } from '@/platform/assets/integration/assetEditorActions'

vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

const selectedLoader = vi.hoisted(() => ({ found: false }))

vi.mock(import('@/platform/assets/integration/assetEditorActions'), () => ({
  useAssetEditorActions: () =>
    fromPartial<ReturnType<typeof useAssetEditorActions>>({
      findSelectedLoader: () =>
        selectedLoader.found ? fromPartial<LGraphNode>({}) : undefined
    })
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      assetDetails: {
        asNewNode: 'As a new {nodeType} node',
        copyFileName: 'Copy file name',
        insertIntoWorkflow: 'Insert into workflow',
        intoSelectedNode: 'Into the selected node'
      },
      mediaAsset: {
        actions: {
          delete: 'Delete',
          download: 'Download',
          exportWorkflow: 'Export workflow',
          moreOptions: 'More options',
          openWorkflow: 'Open as workflow in new tab'
        }
      }
    }
  }
})

function asset(name: string, tags = ['output']): AssetItem {
  return {
    id: name,
    name,
    tags,
    created_at: '2026-01-01T00:00:00',
    updated_at: '2026-01-01T00:00:00'
  }
}

async function openMenu(
  open: AssetItem,
  { canDelete = true, hasWorkflow = true } = {}
) {
  const onDelete = vi.fn()
  const onLeave = vi.fn()
  render(AssetDetailsActionsMenu, {
    props: { asset: open, canDelete, hasWorkflow, onDelete, onLeave },
    global: { plugins: [i18n] }
  })
  await userEvent.click(screen.getByRole('button', { name: 'More options' }))
  return { onDelete, onLeave }
}

function itemNames() {
  return screen.getAllByRole('menuitem').map((item) => item.textContent.trim())
}

describe('AssetDetailsActionsMenu', () => {
  const actions = useMediaAssetActions()

  beforeEach(() => {
    selectedLoader.found = false
    vi.mocked(actions.addWorkflow).mockResolvedValue(true)
    vi.mocked(actions.addToSelectedNode).mockReturnValue(true)
    vi.mocked(actions.openWorkflow).mockResolvedValue(true)
  })

  it('offers every action for a generated image', async () => {
    await openMenu(asset('photo.png'))

    expect(itemNames()).toEqual([
      'Download',
      'Insert into workflow',
      'Open as workflow in new tab',
      'Export workflow',
      'Copy file name',
      'Delete'
    ])
  })

  it('leaves out insert for a type with no loader node, and delete when it is not allowed', async () => {
    await openMenu(asset('model.glb'), { canDelete: false })

    expect(itemNames()).toEqual([
      'Download',
      'Open as workflow in new tab',
      'Export workflow',
      'Copy file name'
    ])
  })

  it('leaves out the workflow actions for an asset that carries none', async () => {
    await openMenu(asset('photo.jpg', ['input']), { hasWorkflow: false })

    expect(itemNames()).not.toContain('Open as workflow in new tab')
    expect(itemNames()).not.toContain('Export workflow')
  })

  it('downloads the asset and stays open', async () => {
    const open = asset('photo.png')
    const { onLeave } = await openMenu(open)

    await userEvent.click(screen.getByRole('menuitem', { name: 'Download' }))

    expect(actions.downloadAssets).toHaveBeenCalledWith([open])
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('leaves once the workflow opens', async () => {
    const open = asset('photo.png')
    const { onLeave } = await openMenu(open)

    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Open as workflow in new tab' })
    )

    expect(actions.openWorkflow).toHaveBeenCalledWith(open)
    await vi.waitFor(() => expect(onLeave).toHaveBeenCalledOnce())
  })

  it('stays when the workflow cannot be opened', async () => {
    vi.mocked(actions.openWorkflow).mockResolvedValue(false)
    const { onLeave } = await openMenu(asset('photo.png'))

    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Open as workflow in new tab' })
    )

    await vi.waitFor(() => expect(actions.openWorkflow).toHaveBeenCalled())
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('copies the file name', async () => {
    const open = asset('photo.png')
    await openMenu(open)

    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Copy file name' })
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
        screen.getByRole('menuitem', { name: 'Insert into workflow' })
      )
      return handlers
    }

    it('adds a new loader node named after the file type', async () => {
      const open = asset('clip.mp4')
      const { onLeave } = await openInsert(open)

      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'As a new LoadVideo node' })
      )

      expect(actions.addWorkflow).toHaveBeenCalledWith(open)
      await vi.waitFor(() => expect(onLeave).toHaveBeenCalledOnce())
    })

    it('cannot target a node while no matching loader is selected', async () => {
      await openInsert(asset('photo.png'))

      expect(
        await screen.findByRole('menuitem', { name: 'Into the selected node' })
      ).toHaveAttribute('aria-disabled', 'true')
    })

    it('puts the file on the selected loader node', async () => {
      selectedLoader.found = true
      const open = asset('photo.png')
      const { onLeave } = await openInsert(open)

      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'Into the selected node' })
      )

      expect(actions.addToSelectedNode).toHaveBeenCalledWith(open)
      await vi.waitFor(() => expect(onLeave).toHaveBeenCalledOnce())
    })
  })
})
