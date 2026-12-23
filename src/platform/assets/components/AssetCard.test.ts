import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import AssetCard from '@/platform/assets/components/AssetCard.vue'
import type { AssetDisplayItem } from '@/platform/assets/composables/useAssetBrowser'
import * as resolveModelNodeFromAsset from '@/platform/assets/integration/resolveModelNodeFromAsset'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDialogStore } from '@/stores/dialogStore'

const mockDeleteAsset = vi.hoisted(() => vi.fn<() => Promise<boolean>>())

vi.mock(
  import('@/platform/assets/integration/resolveModelNodeFromAsset'),
  () => ({
    canCreateNodeForAsset: vi.fn(() => true),
  }),
)

vi.mock<unknown>(import('@/platform/assets/services/assetService'), () => ({
  assetService: {
    deleteAsset: mockDeleteAsset,
  },
}))

vi.mock(import('@/components/dialog/confirm/confirmDialog'), () => ({
  showConfirmDialog: vi.fn(),
}))

const HASH = 'blake3:abc123def456'
const ORIGINAL_FILENAME = 'sunset_photo.png'

function createDisplayAsset(
  overrides: Partial<AssetDisplayItem> = {},
): AssetDisplayItem {
  return fromPartial({
    id: 'asset-1',
    name: HASH,
    hash: HASH,
    tags: ['input'],
    preview_url: '/preview.png',
    secondaryText: '',
    badges: [],
    stats: {},
    user_metadata: {},
    metadata: { filename: ORIGINAL_FILENAME },
    ...overrides,
  })
}

function renderCard(
  asset: AssetDisplayItem,
  { requireNodeProvider = false }: { requireNodeProvider?: boolean } = {},
) {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: {} },
    missingWarn: false,
    fallbackWarn: false,
  })
  return render(AssetCard, {
    props: { asset, interactive: true, requireNodeProvider },
    global: {
      plugins: [i18n],
    },
  })
}

beforeEach(() => {
  vi.mocked(resolveModelNodeFromAsset.canCreateNodeForAsset).mockReturnValue(
    true,
  )
  vi.mocked(useSettingStore().get).mockImplementation(() => 0)
  vi.mocked(useAssetDownloadStore().isDownloadedThisSession).mockImplementation(
    () => false,
  )
  vi.mocked(useAssetDownloadStore().acknowledgeAsset).mockImplementation(
    () => undefined,
  )
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => undefined)
})

describe('AssetCard', () => {
  it.for([true, false])(
    'shows Library origin only for library cards: %s',
    (isWorkspaceLibrary) => {
      renderCard(createDisplayAsset({ isWorkspaceLibrary }))
      expect(screen.queryByText('assetBrowser.library') !== null).toBe(
        isWorkspaceLibrary,
      )
    },
  )

  it('closes the asset menu before opening the delete confirmation', async () => {
    renderCard(createDisplayAsset({ is_immutable: false }))

    await userEvent.click(screen.getAllByRole('button')[1])
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'g.delete' }),
    )

    expect(showConfirmDialog).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menuitem', { name: 'g.delete' })).toBeNull()
  })

  it('allows widget assignment without a node provider', async () => {
    const user = userEvent.setup()
    vi.mocked(resolveModelNodeFromAsset.canCreateNodeForAsset).mockReturnValue(
      false,
    )

    const { emitted } = renderCard(createDisplayAsset())
    await user.click(screen.getByRole('button', { name: 'g.use' }))

    expect(emitted()).toHaveProperty('select')
  })

  it('exposes and blocks node creation when the asset has no provider', async () => {
    const user = userEvent.setup()
    vi.mocked(resolveModelNodeFromAsset.canCreateNodeForAsset).mockReturnValue(
      false,
    )

    const { emitted } = renderCard(createDisplayAsset(), {
      requireNodeProvider: true,
    })
    const useButton = screen.getByRole('button', {
      name: 'g.use: assetBrowser.useDisabledNoProvider',
    })

    expect(useButton).toHaveAttribute('aria-disabled', 'true')
    await user.click(useButton)
    expect(emitted()).not.toHaveProperty('select')
    expect(emitted()).toHaveProperty('focus')
  })

  it('keeps keyboard selection from acknowledging a newly imported asset', async () => {
    const user = userEvent.setup()
    const acknowledgeAsset = vi.mocked(useAssetDownloadStore().acknowledgeAsset)
    const { emitted } = renderCard(createDisplayAsset())

    screen.getByTestId('asset-card').focus()
    await user.keyboard('{Enter}')

    expect(emitted()).toHaveProperty('select')
    expect(acknowledgeAsset).not.toHaveBeenCalled()
  })

  describe('FE-228: filename rendering', () => {
    it('renders the human-readable filename instead of hash when asset.name equals hash', () => {
      const asset = createDisplayAsset()

      renderCard(asset)

      const heading = screen.getByRole('heading', { level: 3 })
      expect(heading).toHaveTextContent(ORIGINAL_FILENAME)
      expect(heading).not.toHaveTextContent(HASH)
    })

    it('falls back to display_name when user_metadata.filename and metadata.filename are absent', () => {
      const asset = createDisplayAsset({
        metadata: undefined,
        user_metadata: undefined,
        display_name: ORIGINAL_FILENAME,
      })

      renderCard(asset)

      const heading = screen.getByRole('heading', { level: 3 })
      expect(heading).toHaveTextContent(ORIGINAL_FILENAME)
      expect(heading).not.toHaveTextContent(HASH)
    })
  })

  describe('preserves user-curated display name', () => {
    const CURATED_NAME = 'My Favorite SDXL LoRA'
    const MODEL_FILENAME = 'lora_v1_epoch4.safetensors'

    it('renders the curated name (user_metadata.name) when it differs from the raw asset.name', () => {
      const asset = createDisplayAsset({
        id: 'model-1',
        name: MODEL_FILENAME,
        hash: undefined,
        tags: ['models', 'loras'],
        user_metadata: { name: CURATED_NAME },
        metadata: { filename: MODEL_FILENAME },
      })

      renderCard(asset)

      const heading = screen.getByRole('heading', { level: 3 })
      expect(heading).toHaveTextContent(CURATED_NAME)
      expect(heading).not.toHaveTextContent(MODEL_FILENAME)
    })

    it('ignores user_metadata.name that duplicates the hash and falls back to metadata.filename', () => {
      const asset = createDisplayAsset({
        name: HASH,
        hash: HASH,
        user_metadata: { name: HASH },
        metadata: { filename: ORIGINAL_FILENAME },
      })

      renderCard(asset)

      const heading = screen.getByRole('heading', { level: 3 })
      expect(heading).toHaveTextContent(ORIGINAL_FILENAME)
      expect(heading).not.toHaveTextContent(HASH)
    })
  })

  it('does not emit deleted when deletion returns false', async () => {
    vi.useFakeTimers()
    mockDeleteAsset.mockResolvedValue(false)
    const asset = createDisplayAsset({ is_immutable: false })
    const result = renderCard(asset)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    await user.click(screen.getByRole('button', { name: 'g.more' }))
    await user.click(screen.getByRole('menuitem', { name: 'g.delete' }))
    const dialogOptions = vi.mocked(showConfirmDialog).mock.calls[0][0]
    const onConfirm = dialogOptions.footerProps?.onConfirm
    assert(typeof onConfirm === 'function', 'Missing confirmation')
    const confirmation = onConfirm()

    await vi.advanceTimersByTimeAsync(0)
    expect(dialogOptions.props?.promptText).toHaveProperty(
      'value',
      'assetBrowser.deletion.failed',
    )
    await vi.runAllTimersAsync()
    await confirmation
    expect(mockDeleteAsset).toHaveBeenCalledWith(asset.id)
    expect(result.emitted('deleted')).toBeUndefined()
  })

  it.for([
    [
      'projects off, mutable with can_modify absent',
      null,
      false,
      undefined,
      true,
    ],
    ['projects off, mutable with can_modify false', null, false, false, false],
    ['projects off, immutable with can_modify true', null, true, true, false],
    [
      'projects on, mutable with can_modify true on viewer',
      listProjectsByRole.viewer,
      false,
      true,
      true,
    ],
    [
      'projects on, mutable with can_modify false on editor',
      listProjectsByRole.editor,
      false,
      false,
      false,
    ],
    [
      'projects on, mutable with can_modify absent on editor',
      listProjectsByRole.editor,
      false,
      undefined,
      false,
    ],
    [
      'projects on, mutable with can_modify absent on viewer',
      listProjectsByRole.viewer,
      false,
      undefined,
      false,
    ],
    [
      'projects on, immutable with can_modify true',
      listProjectsByRole.editor,
      true,
      true,
      false,
    ],
  ] as const)(
    'gates delete menu trigger for %s',
    async ([, response, isImmutable, canModify, expected]) => {
      try {
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select('proj-studio')
        }
        renderCard(
          createDisplayAsset({
            is_immutable: isImmutable,
            can_modify: canModify,
          }),
        )
        const more = screen.queryByRole('button', { name: 'g.more' })
        expect(more !== null).toBe(expected)
      } finally {
        setSelectedProjectId(undefined)
      }
    },
  )
})
