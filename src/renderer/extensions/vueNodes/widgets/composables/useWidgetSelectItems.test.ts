import { fetchRequests, respondToFetch } from '@comfyorg/test-utils/fetch'
import { fromPartial } from '@total-typescript/shoehorn'
import { computed, effectScope, nextTick, ref, toValue } from 'vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { OwnershipOption } from '@comfyorg/assets-core/filtering'
import { useWidgetSelectActions } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetSelectActions'
import { useWidgetSelectItems } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetSelectItems'
import type { UseWidgetSelectItemsOptions } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetSelectItems'
import { registerTestWidget } from '@/renderer/extensions/vueNodes/widgets/components/widgetTestUtils'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { api } from '@/scripts/api'
import { isPaged, pagedItems } from '@/utils/pagedList'

vi.mock(import('@/platform/assets/composables/useAssetFilterOptions'), () => ({
  useAssetFilterOptions: () => ({
    ownershipOptions: computed(() => []),
    availableBaseModels: computed(() => []),
    availableFileFormats: computed(() => []),
  }),
}))

function makeAsset(
  id: string,
  name: string,
  overrides: Partial<AssetItem> = {},
): AssetItem {
  return fromPartial({
    id,
    name,
    tags: ['input'],
    metadata: { kind: 'image' },
    ...overrides,
  })
}

const makeInput = (id: string, name: string, previewUrl = ''): AssetItem =>
  makeAsset(id, name, { tags: ['input'], preview_url: previewUrl })

const makeOutput = (
  id: string,
  name: string,
  overrides: Partial<AssetItem> = {},
): AssetItem => makeAsset(id, name, { tags: ['output'], ...overrides })

const DEFAULT_INPUTS: AssetItem[] = [
  makeInput('input-0', 'img_001.png'),
  makeInput('input-1', 'photo_abc.jpg'),
  makeInput('input-2', 'hash789.png'),
]

const filterSelected = ref('all')
const ownershipSelected = ref<OwnershipOption>('all')
const baseModelSelected = ref<Set<string>>(new Set())

function createDefaultOptions(
  overrides: Partial<UseWidgetSelectItemsOptions> = {},
): UseWidgetSelectItemsOptions {
  return {
    getOptionLabel: () => undefined,
    modelValue: ref<string | undefined>('img_001.png'),
    assetKind: () => 'image' as const,
    assetData: null,
    isAssetMode: () => false,
    filterSelected,
    ownershipSelected,
    baseModelSelected,
    ...overrides,
  }
}

const storeAssets = {
  input: [] as AssetItem[],
  flatOutput: [] as AssetItem[],
}

beforeEach(() => {
  respondToFetch('/internal/files/input', () => Response.json([]))
  vi.spyOn(api, 'getHistory').mockResolvedValue([])
  storeAssets.input = [...DEFAULT_INPUTS]
  storeAssets.flatOutput = []
  const store = useAssetsStore()
  vi.spyOn(store.inputAssets, 'items', 'get').mockImplementation(
    () => storeAssets.input,
  )
  vi.spyOn(store.flatOutputAssets, 'items', 'get').mockImplementation(
    () => storeAssets.flatOutput,
  )
  filterSelected.value = 'all'
  ownershipSelected.value = 'all'
  baseModelSelected.value = new Set()
})

describe('useWidgetSelectItems', () => {
  it.for([
    ['sub/x.png [output]', 'x.png', 'output', 'sub'],
    ['a/b/x.png [temp]', 'x.png', 'temp', 'a/b'],
    ['clipspace/x.png', 'x.png', 'input', 'clipspace'],
    ['sub\\x.png [output]', 'x.png', 'output', 'sub'],
    ['12:30.png [output]', '12:30.png', 'output', undefined],
  ])('previews the relative path %s', ([value, filename, type, subfolder]) => {
    const { dropdownItems } = useWidgetSelectItems(
      createDefaultOptions({ modelValue: ref(value) }),
    )
    const item = pagedItems(dropdownItems.value)[0]
    const url = new URL(item.preview_url ?? '', 'http://localhost')
    expect(url.pathname).toBe('/api/view')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      filename,
      type,
      ...(subfolder ? { subfolder } : {}),
    })
  })

  it.for([
    '/x.png [output]',
    '\\x.png [output]',
    'sub/x.png/ [output]',
    'sub//x.png [output]',
    'D:\\x.png [output]',
    'D:x.png [output]',
    'sub/../x.png [output]',
  ])('does not preview the unsafe path %s', (value) => {
    const { dropdownItems } = useWidgetSelectItems(
      createDefaultOptions({ modelValue: ref(value) }),
    )
    expect(pagedItems(dropdownItems.value)[0].preview_url).toBe('')
  })

  it('keeps identically named outputs in distinct subfolders', () => {
    storeAssets.flatOutput = ['first', 'second'].map((subfolder) =>
      makeOutput(subfolder, 'same.png', { user_metadata: { subfolder } }),
    )
    const { dropdownItems } = useWidgetSelectItems(
      createDefaultOptions({
        modelValue: ref(undefined),
        filterSelected: 'outputs',
      }),
    )
    expect(pagedItems(dropdownItems.value).map((item) => item.name)).toEqual([
      'first/same.png [output]',
      'second/same.png [output]',
    ])
  })

  it('selects a hashed generated output by its local loader path', () => {
    const previewUrl = '/api/assets/hashed-media/content'
    storeAssets.flatOutput = [
      makeOutput('hashed-media', 'storage-name.png', {
        hash: `blake3:${'a'.repeat(64)}`,
        loader_path: 'renders/day-2/storage-name.png',
        display_name: 'Human label.png',
        preview_url: previewUrl,
      }),
    ]
    const modelValue = ref<string>()
    const { dropdownItems, selectedSet } = useWidgetSelectItems(
      createDefaultOptions({ modelValue, filterSelected: 'outputs' }),
    )
    const { updateSelectedItems } = useWidgetSelectActions({
      modelValue,
      dropdownItems: () => pagedItems(dropdownItems.value),
      widgetId: registerTestWidget({ name: 'image', type: 'combo', value: '' }),
      uploadFolder: 'input',
      uploadSubfolder: undefined,
    })

    updateSelectedItems(new Set(['hashed-media']))

    expect(modelValue.value).toBe('renders/day-2/storage-name.png [output]')
    expect([...selectedSet.value]).toEqual(['hashed-media'])
    expect(pagedItems(dropdownItems.value)).toMatchObject([
      { label: 'Human label.png', preview_url: previewUrl },
    ])
  })

  describe('base asset mapping', () => {
    it.for([
      {
        case: 'a temporary subfolder output',
        kind: 'image',
        asset: makeOutput('temporary-media', 'transient.png', {
          tags: ['output', 'temp'],
          hash: `blake3:${'b'.repeat(64)}`,
          user_metadata: {
            jobId: 'temporary-job',
            subfolder: 'previews/draft',
          },
        }),
        expectedName: 'previews/draft/transient.png [temp]',
        expectedLabel: 'transient.png',
      },
      {
        case: 'a nested loader path',
        kind: 'mesh',
        asset: makeOutput('nested-mesh', 'model.glb', {
          metadata: { kind: 'mesh' },
          loader_path: 'scenes/props/model.glb',
        }),
        expectedName: 'scenes/props/model.glb [output]',
        expectedLabel: 'model.glb',
      },
    ] as const)(
      'preserves the serialized identity of $kind media from $case',
      ({ kind, asset, expectedName, expectedLabel }) => {
        storeAssets.flatOutput = [asset]
        const { dropdownItems, selectedSet } = useWidgetSelectItems(
          createDefaultOptions({
            assetKind: kind,
            filterSelected: 'outputs',
            modelValue: expectedName,
          }),
        )

        expect(pagedItems(dropdownItems.value)).toMatchObject([
          { id: asset.id, name: expectedName, label: expectedLabel },
        ])
        expect([...selectedSet.value]).toEqual([asset.id])
      },
    )

    it('maps store input assets to dropdown items', () => {
      const { dropdownItems } = useWidgetSelectItems(createDefaultOptions())
      expect(pagedItems(dropdownItems.value)).toHaveLength(3)
      expect(pagedItems(dropdownItems.value)[0]).toMatchObject({
        id: 'input-0',
        name: 'img_001.png',
        label: 'img_001.png',
      })
    })

    it('labels items from the asset display name, ignoring getOptionLabel', () => {
      storeAssets.input = [
        makeAsset('input-0', 'img_001.png', {
          tags: ['input'],
          display_name: 'Friendly Name',
        }),
      ]
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({
          getOptionLabel: () => (value: string) => `Custom: ${value}`,
        }),
      )
      expect(pagedItems(dropdownItems.value)[0].label).toBe('Friendly Name')
    })

    it('passes the asset preview_url through unchanged', () => {
      const previewUrl = '/api/view?filename=img_001.png&type=input'
      storeAssets.input = [makeInput('input-0', 'img_001.png', previewUrl)]
      const { dropdownItems } = useWidgetSelectItems(createDefaultOptions())
      expect(pagedItems(dropdownItems.value)[0].preview_url).toBe(previewUrl)
    })

    it.for([
      {
        source: 'stored preview',
        preview: { preview_id: 'hdr-poster' },
        expectedPreview: '/api/assets/hdr-poster/content?disposition=inline',
      },
      {
        source: 'safe thumbnail',
        preview: {
          thumbnail_url: '/api/view?filename=sky-thumb.png&type=output',
        },
        expectedPreview: '/api/view?filename=sky-thumb.png&type=output',
      },
      {
        source: 'raw HDR only',
        preview: {},
        expectedPreview: '',
      },
    ])(
      'uses a browser-safe image for $source',
      ({ preview, expectedPreview }) => {
        storeAssets.flatOutput = [
          makeOutput('hdr-output', 'sky.exr', {
            preview_url: '/api/view?filename=sky.exr&type=output',
            ...preview,
          }),
        ]
        const { dropdownItems } = useWidgetSelectItems(
          createDefaultOptions({
            filterSelected: 'outputs',
            modelValue: undefined,
          }),
        )

        expect(pagedItems(dropdownItems.value)).toMatchObject([
          { id: 'hdr-output', preview_url: expectedPreview },
        ])
      },
    )

    it.for([
      {
        source: 'its own stored preview',
        preview: { preview_id: 'mesh-thumb' },
        expectedPreview: '/api/assets/mesh-thumb/content',
      },
      {
        source: 'the preview URL of its stored preview',
        preview: {
          preview_id: 'mesh-thumb',
          preview_url: '/view?filename=mesh-thumb.png&type=output',
        },
        expectedPreview: '/api/view?filename=mesh-thumb.png&type=output',
      },
      {
        source: 'no stored preview',
        preview: { preview_url: '/api/view?filename=tiger.glb&type=input' },
        expectedPreview: '',
      },
    ])('previews a 3D row from $source', ({ preview, expectedPreview }) => {
      storeAssets.input = [
        makeAsset('mesh-0', 'tiger.glb', {
          metadata: { kind: 'mesh' },
          ...preview,
        }),
      ]
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({
          assetKind: () => 'mesh' as const,
          modelValue: ref(undefined),
        }),
      )

      expect(pagedItems(dropdownItems.value)).toMatchObject([
        { id: 'mesh-0', preview_url: expectedPreview },
      ])
    })

    it('annotates output assets with [output]', async () => {
      storeAssets.flatOutput = [makeOutput('out-1', 'kept.png')]
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      filterSelected.value = 'outputs'
      await nextTick()

      expect(pagedItems(dropdownItems.value)).toHaveLength(1)
      expect(pagedItems(dropdownItems.value)[0]).toMatchObject({
        name: 'kept.png [output]',
        label: 'kept.png',
      })
    })

    it('filters base assets by kind', () => {
      storeAssets.input = [
        makeInput('input-0', 'img_001.png'),
        makeAsset('mesh-0', 'model.glb', {
          tags: ['input'],
          metadata: { kind: 'mesh' },
        }),
      ]
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      expect(pagedItems(dropdownItems.value)).toHaveLength(1)
      expect(pagedItems(dropdownItems.value)[0].name).toBe('img_001.png')
    })

    it('falls back to the filename media type when metadata.kind is absent', () => {
      storeAssets.input = [
        makeAsset('img-0', 'legacy.png', { tags: ['input'], metadata: {} }),
        makeAsset('mesh-0', 'legacy.glb', { tags: ['input'], metadata: {} }),
      ]
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      expect(pagedItems(dropdownItems.value).map((i) => i.name)).toEqual([
        'legacy.png',
      ])
    })

    it('returns empty when the store has no assets and no modelValue', () => {
      storeAssets.input = []
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      expect(pagedItems(dropdownItems.value)).toHaveLength(0)
    })
  })

  describe('filterSelected source', () => {
    it('reads flatOutputAssets when filtering outputs', async () => {
      storeAssets.input = [makeInput('input-0', 'img_001.png')]
      storeAssets.flatOutput = [makeOutput('out-1', 'render.png')]
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      filterSelected.value = 'outputs'
      await nextTick()

      expect(pagedItems(dropdownItems.value).map((i) => i.name)).toEqual([
        'render.png [output]',
      ])
    })

    it('uses allAssets for the default filter when present', () => {
      vi.spyOn(useAssetsStore().allAssets, 'items', 'get').mockReturnValue([
        makeInput('a-in', 'x.png'),
        makeOutput('a-out', 'y.png'),
      ])
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      expect(pagedItems(dropdownItems.value).map((i) => i.name)).toEqual([
        'x.png',
        'y.png [output]',
      ])
    })

    it('keeps later pages available through the mapped dropdown source', async () => {
      const source = useAssetsStore().flatOutputAssets
      const items = ref<AssetItem[]>([])
      vi.spyOn(source, 'items', 'get').mockImplementation(() => items.value)
      vi.spyOn(source, 'loadMore').mockImplementation(async () => {
        items.value = [makeOutput('later', 'later.png')]
        return true
      })
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({
          filterSelected: 'outputs',
          modelValue: undefined,
        }),
      )
      assert(isPaged(dropdownItems.value))
      await dropdownItems.value.loadMore()

      expect(pagedItems(dropdownItems.value).map((i) => i.name)).toEqual([
        'later.png [output]',
      ])
    })
  })

  describe('missing value fallback', () => {
    it('retains a selected media value removed by kind filtering', () => {
      storeAssets.input = [makeAsset('legacy', 'legacy.tga', { metadata: {} })]
      const { dropdownItems, selectedSet } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: 'legacy.tga' }),
      )

      expect(pagedItems(dropdownItems.value)).toMatchObject([
        { id: 'missing-legacy.tga', name: 'legacy.tga' },
      ])
      expect([...selectedSet.value]).toEqual(['missing-legacy.tga'])
    })

    it('adds a fallback item when modelValue is absent from base assets', () => {
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref('template_image.png') }),
      )
      expect(pagedItems(dropdownItems.value)[0].id).toBe(
        'missing-template_image.png',
      )
      expect(pagedItems(dropdownItems.value)[0].name).toBe('template_image.png')
    })

    it('applies getOptionLabel to the fallback label', () => {
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({
          modelValue: ref('template_image.png'),
          getOptionLabel: () => (value: string) => `Custom: ${value}`,
        }),
      )
      expect(pagedItems(dropdownItems.value)[0].label).toBe(
        'Custom: template_image.png',
      )
    })

    it('leaves the fallback preview empty for mesh kind', () => {
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({
          modelValue: ref('3d/model.glb'),
          assetKind: () => 'mesh',
        }),
      )
      expect(pagedItems(dropdownItems.value)[0].preview_url).toBe('')
    })

    it('does not add a fallback when modelValue matches a base asset', () => {
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref('img_001.png') }),
      )
      expect(pagedItems(dropdownItems.value)).toHaveLength(3)
      expect(
        pagedItems(dropdownItems.value).every(
          (item) => !item.id.startsWith('missing-'),
        ),
      ).toBe(true)
    })

    it('does not add a fallback when modelValue is undefined', () => {
      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      expect(pagedItems(dropdownItems.value)).toHaveLength(3)
      expect(
        pagedItems(dropdownItems.value).every(
          (item) => !item.id.startsWith('missing-'),
        ),
      ).toBe(true)
    })
  })

  describe('cloud asset mode', () => {
    const createTestAsset = (id: string, name: string, previewUrl: string) =>
      fromPartial<AssetItem>({ id, name, preview_url: previewUrl, tags: [] })

    const assetDataFor = (items: AssetItem[]) => ({
      category: computed(() => 'checkpoints'),
      assets: computed(() => items),
      isLoading: computed(() => false),
      error: computed(() => null),
    })

    it.for([
      {
        scenario: 'loader path without filename metadata',
        loader_path: 'flux/model.safetensors',
        metadata: {},
        expected: 'flux/model.safetensors',
      },
      {
        scenario: 'loader path overrides filename metadata',
        loader_path: 'flux/model.safetensors',
        metadata: { filename: 'download/model.safetensors' },
        expected: 'flux/model.safetensors',
      },
      {
        scenario: 'null loader path falls back to canonical filename',
        loader_path: null,
        metadata: { filename: 'legacy/model.safetensors' },
        expected: 'legacy/model.safetensors',
      },
      {
        scenario: 'absent loader path falls back to canonical filename',
        loader_path: undefined,
        metadata: { filename: 'legacy/model.safetensors' },
        expected: 'legacy/model.safetensors',
      },
      {
        scenario: 'legacy asset without filename metadata',
        loader_path: undefined,
        metadata: {},
        expected: 'model.safetensors',
      },
    ])(
      'preserves model selection identity: $scenario',
      ({ loader_path, metadata, expected }) => {
        const asset = fromPartial<AssetItem>({
          id: 'model-asset',
          name: 'model.safetensors',
          hash: 'blake3:model-content',
          loader_path,
          metadata,
          tags: ['models', 'checkpoints'],
        })
        const { dropdownItems, selectedSet } = useWidgetSelectItems(
          createDefaultOptions({
            modelValue: ref(expected),
            assetKind: () => 'model',
            isAssetMode: () => true,
            assetData: assetDataFor([asset]),
          }),
        )

        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual([expected])
        expect(pagedItems(dropdownItems.value).map((item) => item.id)).toEqual([
          'model-asset',
        ])
        expect(selectedSet.value).toEqual(new Set(['model-asset']))
      },
    )

    it.for([
      {
        filter: 'ownership',
        ownershipSelected: 'my-models',
        baseModelSelected: new Set<string>(),
      },
      {
        filter: 'base model',
        ownershipSelected: 'all',
        baseModelSelected: new Set(['SDXL']),
      },
    ] satisfies {
      filter: string
      ownershipSelected: OwnershipOption
      baseModelSelected: Set<string>
    }[])(
      'retains selected model display after $filter filtering',
      (filters) => {
        const { dropdownItems, selectedSet } = useWidgetSelectItems(
          createDefaultOptions({
            modelValue: 'model.safetensors',
            assetKind: 'model',
            isAssetMode: true,
            assetData: assetDataFor([
              makeAsset('public-model', 'model.safetensors', {
                is_immutable: true,
                metadata: { base_model: 'SD1.5' },
              }),
            ]),
            ...filters,
          }),
        )

        expect(pagedItems(dropdownItems.value)).toMatchObject([
          { id: 'missing-model.safetensors', name: 'model.safetensors' },
        ])
        expect([...selectedSet.value]).toEqual(['missing-model.safetensors'])
      },
    )

    it('shows only available cloud assets', () => {
      const assetData = assetDataFor([
        createTestAsset('asset-1', 'model_a.safetensors', 'https://a.jpg'),
        createTestAsset('asset-2', 'model_b.safetensors', 'https://b.jpg'),
      ])

      const { dropdownItems } = useWidgetSelectItems(
        createDefaultOptions({
          modelValue: ref('model_a.safetensors'),
          assetKind: () => 'model',
          isAssetMode: () => true,
          assetData,
        }),
      )

      expect(pagedItems(dropdownItems.value).map((i) => i.name)).toEqual([
        'model_a.safetensors',
        'model_b.safetensors',
      ])
    })

    it('keeps an empty model library empty for a saved filename', () => {
      const { dropdownItems, selectedSet } = useWidgetSelectItems(
        createDefaultOptions({
          modelValue: 'missing.safetensors',
          assetKind: 'model',
          isAssetMode: true,
          assetData: assetDataFor([]),
        }),
      )

      expect(pagedItems(dropdownItems.value)).toEqual([])
      expect(selectedSet.value.size).toBe(0)
    })

    it('checks the saved model only when it appears in the library', () => {
      const name = 'SUPIR-v0Q_fp16.safetensors'
      const saved = ref(name)
      const assets = ref([createTestAsset('other', 'other.safetensors', '')])
      const { dropdownItems, selectedSet } = useWidgetSelectItems(
        createDefaultOptions({
          modelValue: saved,
          assetKind: 'unknown',
          isAssetMode: true,
          assetData: assetDataFor(assets.value),
        }),
      )

      expect(pagedItems(dropdownItems.value).map((item) => item.id)).toEqual([
        'other',
      ])
      expect(selectedSet.value.size).toBe(0)

      assets.value.push({
        ...createTestAsset('supir', 'patch.safetensors', ''),
        loader_path: name,
      })
      expect(selectedSet.value).toEqual(new Set(['supir']))

      assets.value.pop()
      expect(selectedSet.value.size).toBe(0)
      expect(saved.value).toBe(name)
    })
  })

  describe('selectedSet', () => {
    it('returns empty set when modelValue is undefined', () => {
      const { selectedSet } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref(undefined) }),
      )
      expect(selectedSet.value.size).toBe(0)
    })

    it('returns set with matching item id when modelValue matches', () => {
      const { selectedSet } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref('img_001.png') }),
      )
      expect(selectedSet.value.size).toBe(1)
      expect(selectedSet.value.has('input-0')).toBe(true)
    })

    it('returns set with missing item id when modelValue matches no input', () => {
      const { selectedSet } = useWidgetSelectItems(
        createDefaultOptions({ modelValue: ref('nonexistent.png') }),
      )
      expect(selectedSet.value.size).toBe(1)
      expect(selectedSet.value.has('missing-nonexistent.png')).toBe(true)
    })
  })

  describe('missing-media placeholder suppression', () => {
    let rootId: RootGraphId

    beforeEach(() => {
      const rootGraph = new LGraph()
      useCanvasStore().currentGraph = rootGraph
      rootId = toRootGraphId(rootGraph.id)
    })

    it.for([
      { value: 'same.png', kept: 'same.png [output]' },
      { value: 'same.png [output]', kept: 'same.png' },
    ])(
      'excludes loaded confirmed-missing $value without hiding another root',
      ({ value, kept }) => {
        storeAssets.input = [makeInput('input', 'same.png')]
        storeAssets.flatOutput = [makeOutput('output', 'same.png')]
        const { dropdownItems, selectedSet } = useWidgetSelectItems(
          createDefaultOptions({ modelValue: value }),
        )
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['same.png', 'same.png [output]'])

        useMissingMediaStore().setMissingMedia(rootId, [
          {
            nodeId: '7',
            nodeType: 'LoadImage',
            widgetName: 'image',
            mediaType: 'image',
            name: value,
            isMissing: true,
          },
        ])

        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual([kept])
        expect([...selectedSet.value]).toEqual([])
      },
    )

    it('does not surface a missing-value placeholder when the modelValue is confirmed missing', async () => {
      const modelValue = ref<string | undefined>('gone.png [output]')

      const store = useMissingMediaStore()
      store.setMissingMedia(rootId, [
        {
          nodeId: '7',
          nodeType: 'LoadImage',
          widgetName: 'image',
          mediaType: 'image',
          name: 'gone.png [output]',
          isMissing: true,
        },
      ])

      const { dropdownItems, selectedSet } = useWidgetSelectItems(
        createDefaultOptions({ modelValue }),
      )
      await nextTick()

      const names = pagedItems(dropdownItems.value).map((i) => i.name)
      expect(names).not.toContain('gone.png [output]')
      expect(selectedSet.value.size).toBe(0)
    })
  })

  describe('server filename search', () => {
    function assetResponse(
      assets: AssetItem[],
      {
        hasMore = false,
        nextCursor,
      }: { hasMore?: boolean; nextCursor?: string } = {},
    ): Response {
      const body: AssetResponse = {
        assets: assets.map((asset) => ({
          ...asset,
          created_at: '2026-12-19T00:00:00Z',
          updated_at: '2026-12-19T00:00:00Z',
        })),
        total: assets.length,
        has_more: hasMore,
        ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }),
      }
      return Response.json(body)
    }

    function queryParamsForAssetsRequests() {
      return fetchRequests(/\/api\/assets\?/).map((request) =>
        Object.fromEntries(
          new URL(request.url, 'http://localhost').searchParams,
        ),
      )
    }

    beforeEach(() => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      vi.spyOn(api, 'getServerFeature').mockImplementation((key) =>
        key === 'assets' ? true : undefined,
      )
    })

    function setupSearch(
      initialQuery = '',
      overrides: Partial<UseWidgetSelectItemsOptions> = {},
    ) {
      const searchQuery = ref(initialQuery)
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const result = scope.run(() =>
        useWidgetSelectItems(
          createDefaultOptions({
            modelValue: ref(undefined),
            searchQuery,
            ...overrides,
          }),
        ),
      )!
      return { searchQuery, ...result }
    }

    it('queries /api/assets with name_contains and restores the store list when cleared', async () => {
      const target = makeInput('page-4-target', 'rare-picker-target.png')
      respondToFetch(/\/api\/assets\?/, (input) => {
        const url = new URL(String(input), 'http://localhost')
        if (url.searchParams.get('name_contains') === 'rare-picker-target') {
          return assetResponse([target])
        }
        return assetResponse(DEFAULT_INPUTS, {
          hasMore: true,
          nextCursor: 'cursor-2',
        })
      })

      const { searchQuery, dropdownItems } = setupSearch()
      expect(
        pagedItems(dropdownItems.value).map((item) => item.name),
      ).not.toContain('rare-picker-target.png')

      searchQuery.value = '  rare-picker-target  '
      await vi.advanceTimersByTimeAsync(250)
      await vi.waitFor(() => {
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['rare-picker-target.png'])
      })

      expect(queryParamsForAssetsRequests()).toContainEqual(
        expect.objectContaining({
          name_contains: 'rare-picker-target',
          tags_any: 'input,output,temp',
        }),
      )
      assert(isPaged(dropdownItems.value))
      expect(toValue(dropdownItems.value.hasMore)).toBe(false)

      searchQuery.value = ''
      await vi.advanceTimersByTimeAsync(250)
      await nextTick()

      expect(pagedItems(dropdownItems.value).map((item) => item.name)).toEqual(
        DEFAULT_INPUTS.map((asset) => asset.name),
      )
    })

    it('queries the active filter tags when switching tabs during search', async () => {
      const matchedInput = makeInput('matched-input', 'needle-in.png')
      const matchedOutput = makeOutput('matched-output', 'needle-out.png')
      respondToFetch(/\/api\/assets\?/, (input) => {
        const url = new URL(String(input), 'http://localhost')
        const tags = url.searchParams.get('tags_any')
        if (tags === 'input') return assetResponse([matchedInput])
        if (tags === 'output,temp') return assetResponse([matchedOutput])
        return assetResponse([matchedInput, matchedOutput])
      })

      const { searchQuery, dropdownItems } = setupSearch()
      searchQuery.value = 'needle'
      await vi.advanceTimersByTimeAsync(250)
      await vi.waitFor(() => {
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['needle-in.png', 'needle-out.png [output]'])
      })

      filterSelected.value = 'inputs'
      await nextTick()
      await vi.waitFor(() => {
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['needle-in.png'])
      })

      filterSelected.value = 'outputs'
      await nextTick()
      await vi.waitFor(() => {
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['needle-out.png [output]'])
      })

      expect(queryParamsForAssetsRequests()).toEqual([
        expect.objectContaining({
          name_contains: 'needle',
          tags_any: 'input,output,temp',
        }),
        expect.objectContaining({
          name_contains: 'needle',
          tags_any: 'input',
        }),
        expect.objectContaining({
          name_contains: 'needle',
          tags_any: 'output,temp',
        }),
      ])
    })

    it('paginates search results using the same name_contains filter', async () => {
      const page1 = makeInput('match-1', 'match-001.png')
      const page2 = makeInput('match-2', 'match-002.png')
      respondToFetch(/\/api\/assets\?/, (input) => {
        const url = new URL(String(input), 'http://localhost')
        if (url.searchParams.get('after') === 'match-cursor-2') {
          return assetResponse([page2])
        }
        return assetResponse([page1], {
          hasMore: true,
          nextCursor: 'match-cursor-2',
        })
      })

      const { searchQuery, dropdownItems } = setupSearch()
      searchQuery.value = 'match-00'
      await vi.advanceTimersByTimeAsync(250)
      await vi.waitFor(() => {
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['match-001.png'])
      })

      assert(isPaged(dropdownItems.value))
      expect(toValue(dropdownItems.value.hasMore)).toBe(true)
      const advanced = await dropdownItems.value.loadMore()
      expect(advanced).toBe(true)
      expect(pagedItems(dropdownItems.value).map((item) => item.name)).toEqual([
        'match-001.png',
        'match-002.png',
      ])
      expect(queryParamsForAssetsRequests()).toEqual([
        expect.objectContaining({
          name_contains: 'match-00',
          tags_any: 'input,output,temp',
        }),
        expect.objectContaining({
          name_contains: 'match-00',
          after: 'match-cursor-2',
          tags_any: 'input,output,temp',
        }),
      ])
    })

    it('keeps loaded typo matches when the server search returns nothing', async () => {
      storeAssets.input = [makeInput('loaded-1', 'ordinary-0001.png')]
      respondToFetch(/\/api\/assets\?/, () => assetResponse([]))

      const { searchQuery, dropdownItems } = setupSearch()
      searchQuery.value = 'ordinry'
      await vi.advanceTimersByTimeAsync(250)
      await vi.waitFor(() => {
        expect(queryParamsForAssetsRequests()).toContainEqual(
          expect.objectContaining({ name_contains: 'ordinry' }),
        )
      })

      expect(pagedItems(dropdownItems.value).map((item) => item.name)).toEqual([
        'ordinary-0001.png',
      ])
    })

    it('excludes image compare temp copies from search results on all and outputs', async () => {
      const compareCopy = makeAsset('cmp-1', 'comfy.compare.temp.png', {
        tags: ['temp'],
      })
      const realOutput = makeOutput('out-1', 'compare-shot.png')
      respondToFetch(/\/api\/assets\?/, () =>
        assetResponse([compareCopy, realOutput]),
      )

      const { searchQuery, dropdownItems } = setupSearch()
      searchQuery.value = 'compare'
      await vi.advanceTimersByTimeAsync(250)
      await vi.waitFor(() => {
        expect(
          pagedItems(dropdownItems.value).map((item) => item.name),
        ).toEqual(['compare-shot.png [output]'])
      })
    })

    it.for([
      { label: 'blank query', query: '   ', assetsEnabled: true },
      { label: 'assets feature disabled', query: 'rare', assetsEnabled: false },
    ])(
      'skips /api/assets search for $label',
      async ({ query, assetsEnabled }) => {
        vi.spyOn(api, 'getServerFeature').mockImplementation((key) =>
          key === 'assets' ? assetsEnabled : undefined,
        )
        respondToFetch(/\/api\/assets\?/, () => assetResponse([]))

        const { searchQuery } = setupSearch()
        searchQuery.value = query
        await vi.advanceTimersByTimeAsync(300)

        expect(queryParamsForAssetsRequests()).toEqual([])
      },
    )
  })
})
