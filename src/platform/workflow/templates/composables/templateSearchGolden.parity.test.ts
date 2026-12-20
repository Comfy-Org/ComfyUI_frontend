import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import {
  filterTemplatesByCategoryKey,
  templateCategoryFilters,
} from '@comfyorg/shared-frontend-utils/templateCategories'
import {
  buildCorpus,
  runGoldenQuery,
} from '@comfyorg/shared-frontend-utils/templateSearchGolden'
import type {
  CorpusTemplate,
  GoldenQuery,
  IndexCategory,
} from '@comfyorg/shared-frontend-utils/templateSearchGolden'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useTemplateFiltering } from '@/platform/workflow/templates/composables/useTemplateFiltering'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(
  import('@/platform/telemetry/searchQuery/useSearchQueryTracking'),
  () => ({ useSearchQueryTracking: vi.fn() }),
)

const NOW = Date.parse('2026-12-01T00:00:00Z')

const DISTRIBUTIONS: readonly string[] = Object.values(
  TemplateIncludeOnDistributionEnum,
)

function isDistribution(
  value: string,
): value is TemplateIncludeOnDistributionEnum {
  return DISTRIBUTIONS.includes(value)
}

function toTemplateInfo({
  includeOnDistributions,
  ...template
}: CorpusTemplate): TemplateInfo {
  return {
    ...template,
    description: template.description ?? '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    ...(includeOnDistributions && {
      includeOnDistributions: includeOnDistributions.filter(isDistribution),
    }),
  }
}

const index: IndexCategory[] = [
  {
    moduleName: 'default',
    category: 'Applied',
    title: 'Product & Ads',
    isEssential: true,
    templates: [
      {
        name: 'ads_flux',
        title: 'Product photo with Flux',
        description: 'Studio product shots',
        models: ['Flux'],
        tags: ['Image', 'Product'],
        usage: 40,
        date: '2026-11-20',
        searchRank: 200,
      },
      {
        name: 'ads_video',
        title: 'Product video ad',
        description: 'Short ad clip from a photo',
        models: ['Wan'],
        tags: ['Video'],
        usage: 15,
        date: '2026-06-01',
        isApp: true,
      },
    ],
  },
  {
    moduleName: 'default',
    category: 'Foundation',
    title: 'Image',
    templates: [
      {
        name: 'image_flux_t2i',
        title: 'Flux text to image',
        description: 'Generate images from text',
        models: ['Flux'],
        tags: ['Text to Image', 'Image'],
        usage: 900,
        date: '2025-01-01',
        size: 12,
      },
      {
        name: 'image_sdxl',
        title: 'SDXL simple',
        description: 'Classic text to image',
        models: ['SDXL'],
        tags: ['Text to Image'],
        usage: 300,
        date: '2024-03-01',
        size: 6,
      },
      {
        name: 'api_image_edit',
        title: 'Image edit API',
        description: 'Edit an image with a partner model',
        models: ['Gemini'],
        tags: ['Image Edit', 'API'],
        usage: 500,
        date: '2026-10-01',
        openSource: false,
      },
      {
        name: 'image_upscale',
        title: '2x image upscale',
        description: 'Upscale any image',
        models: ['SeedVR2'],
        tags: ['Image Upscale'],
        usage: 120,
        date: '2026-09-15',
        isApp: true,
        size: 3,
      },
    ],
  },
  {
    moduleName: 'default',
    category: 'Foundation',
    title: 'Video',
    templates: [
      {
        name: 'video_wan_i2v',
        title: 'Wan image to video',
        description: 'Animate a photo',
        models: ['Wan'],
        tags: ['Image to Video', 'Video'],
        usage: 700,
        date: '2026-08-01',
        size: 28,
      },
      {
        name: 'api_video_kling',
        title: 'Kling video',
        description: 'Text to video with a partner model',
        models: ['Kling'],
        tags: ['Text to Video', 'API'],
        usage: 650,
        date: '2026-11-01',
        openSource: false,
      },
      {
        name: 'video_local_only',
        title: 'Local video tool',
        description: 'Only on local installs',
        models: ['Wan'],
        tags: ['Video'],
        usage: 5,
        includeOnDistributions: ['local'],
      },
    ],
  },
]

const JAPANESE_TITLES: Record<string, string> = {
  ads_flux: 'Flux で製品写真',
  ads_video: '製品の動画広告',
  image_flux_t2i: 'Flux テキストから画像',
  image_sdxl: 'SDXL シンプル',
  api_image_edit: '画像編集 API',
  image_upscale: '画像を2倍にアップスケール',
  video_wan_i2v: 'Wan 画像から動画',
  api_video_kling: 'Kling 動画',
  video_local_only: 'ローカル動画ツール',
}

const japaneseIndex: IndexCategory[] = index.map((category) => ({
  ...category,
  templates: category.templates.map((template) => ({
    ...template,
    title: JAPANESE_TITLES[template.name],
  })),
}))

const corpus = buildCorpus(index, index)
const japaneseCorpus = buildCorpus(index, japaneseIndex)
const filters = templateCategoryFilters(index)

const MODAL_SORT: Record<string, TemplateSortMode> = {
  relevance: 'relevance',
  recommended: 'recommended',
  popular: 'popular',
  newest: 'newest',
  alphabetical: 'alphabetical',
  size: 'model-size-low-to-high',
}

function goldenQuery(changes: Partial<GoldenQuery>): GoldenQuery {
  return {
    category: 'all',
    model: [],
    tag: [],
    runs_on: [],
    sort: 'popular',
    ...changes,
  }
}

async function modalNames(
  query: GoldenQuery,
  source: CorpusTemplate[] = corpus,
): Promise<string[]> {
  const scope = filterTemplatesByCategoryKey(
    source,
    query.category,
    filters,
  ).filter(
    (template) =>
      query.is_app === undefined || (template.isApp === true) === query.is_app,
  )
  const scopeEffects = effectScope()
  const filtering = scopeEffects.run(() =>
    useTemplateFiltering(ref(scope.map(toTemplateInfo))),
  )
  assert(filtering)
  filtering.searchQuery.value = query.q ?? ''
  await nextTick()
  filtering.selectedModels.value = query.model
  filtering.selectedUseCases.value = query.tag
  filtering.selectedRunsOn.value = query.runs_on
  filtering.sortSelection.value = MODAL_SORT[query.sort]
  await nextTick()
  const names = filtering.filteredTemplates.value.map(
    (template) => template.name,
  )
  scopeEffects.stop()
  return names
}

describe('golden fixture pipeline', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    vi.stubGlobal('__DISTRIBUTION__', 'cloud')
    const settingStore = useSettingStore()
    settingStore.settingValues = {
      'Comfy.Templates.SelectedModels': [],
      'Comfy.Templates.SelectedUseCases': [],
      'Comfy.Templates.SelectedRunsOn': [],
      'Comfy.Templates.SortBy': 'newest',
    }
    vi.spyOn(settingStore, 'set').mockResolvedValue({ status: 'saved' })
  })

  it.for([
    goldenQuery({}),
    goldenQuery({ sort: 'recommended' }),
    goldenQuery({ sort: 'newest' }),
    goldenQuery({ sort: 'alphabetical' }),
    goldenQuery({ sort: 'size' }),
    goldenQuery({ category: 'foundation-video', sort: 'recommended' }),
    goldenQuery({ category: 'basics-product-&-ads', sort: 'newest' }),
    goldenQuery({ category: 'partner-nodes' }),
    goldenQuery({ is_app: true }),
    goldenQuery({ is_app: false, sort: 'alphabetical' }),
    goldenQuery({ model: ['Flux', 'Wan'], sort: 'recommended' }),
    goldenQuery({ model: ['Flux'], tag: ['Image'] }),
    goldenQuery({ category: 'foundation-video', model: ['Flux'] }),
    goldenQuery({ runs_on: ['External or Remote API'] }),
    goldenQuery({ runs_on: ['ComfyUI'], sort: 'size' }),
    goldenQuery({ q: 'video', sort: 'relevance' }),
    goldenQuery({ q: 'video', sort: 'popular' }),
    goldenQuery({ q: 'i2v', sort: 'relevance' }),
    goldenQuery({ q: 'imge', sort: 'relevance' }),
    goldenQuery({ q: 'flux', category: 'foundation-image', sort: 'relevance' }),
    goldenQuery({ q: 'image', model: ['Flux'], sort: 'recommended' }),
  ])('lists the same templates as the modal for %j', async (query) => {
    expect(await modalNames(query)).toEqual(
      runGoldenQuery(corpus, filters, query, NOW).map(
        (template) => template.name,
      ),
    )
  })

  it.for([
    goldenQuery({ sort: 'alphabetical' }),
    goldenQuery({ q: '画像', sort: 'relevance' }),
    goldenQuery({ q: '動', sort: 'relevance' }),
    goldenQuery({ q: '動画', category: 'foundation-video', sort: 'popular' }),
  ])(
    'lists the same templates as the modal for %j in Japanese',
    async (query) => {
      expect(await modalNames(query, japaneseCorpus)).toEqual(
        runGoldenQuery(japaneseCorpus, filters, query, NOW).map(
          (template) => template.name,
        ),
      )
    },
  )
})
