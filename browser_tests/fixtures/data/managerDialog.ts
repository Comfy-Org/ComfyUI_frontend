import type { components as ManagerComponents } from '@comfyorg/api-client/generatedManagerTypes'
import type {
  components as RegistryComponents,
  operations as RegistryOperations,
} from '@comfyorg/registry-types'
import { algoliaHit } from '@e2e/fixtures/data/managerPackStatus'

import type { AlgoliaNodePack } from '@/types/algoliaTypes'

export const MOCK_PACK_A: RegistryComponents['schemas']['Node'] = {
  id: 'test-pack-a',
  name: 'Test Pack A',
  description: 'A test custom node pack',
  downloads: 5000,
  status: 'NodeStatusActive',
  publisher: { id: 'test-publisher', name: 'Test Publisher' },
  latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' },
  repository: 'https://github.com/test/pack-a',
  tags: ['image', 'processing'],
}

export const MOCK_PACK_B: RegistryComponents['schemas']['Node'] = {
  id: 'test-pack-b',
  name: 'Test Pack B',
  description: 'Another test custom node pack for testing search',
  downloads: 3000,
  status: 'NodeStatusActive',
  publisher: { id: 'another-publisher', name: 'Another Publisher' },
  latest_version: { version: '2.1.0', status: 'NodeVersionStatusFlagged' },
  repository: 'https://github.com/test/pack-b',
  tags: ['video', 'generation'],
}

export const MOCK_PACK_C: RegistryComponents['schemas']['Node'] = {
  id: 'test-pack-c',
  name: 'Test Pack C',
  description: 'Third test pack',
  downloads: 100,
  status: 'NodeStatusActive',
  publisher: { id: 'test-publisher', name: 'Test Publisher' },
  latest_version: { version: '0.5.0', status: 'NodeVersionStatusActive' },
  repository: 'https://github.com/test/pack-c',
}

export const UNSAFE_PACK_ID = 'test-pack-unsafe-link'
export const UNSAFE_PACK_NAME = 'Test Pack Unsafe Link'

export const MOCK_PACK_UNSAFE_LINK: RegistryComponents['schemas']['Node'] = {
  id: UNSAFE_PACK_ID,
  name: UNSAFE_PACK_NAME,
  description:
    'Install from [click me](javascript:alert(1)) or read the [docs](https://docs.comfy.org/).',
  downloads: 7,
  status: 'NodeStatusActive',
  publisher: { id: 'test-publisher', name: 'Test Publisher' },
  latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' },
  repository: 'https://github.com/test/pack-unsafe-link',
}

export const MOCK_HIT_UNSAFE_LINK: Partial<AlgoliaNodePack> = {
  ...algoliaHit(MOCK_PACK_UNSAFE_LINK),
  repository_url: MOCK_PACK_UNSAFE_LINK.repository,
  comfy_nodes: ['TestNodeUnsafe1'],
  create_time: '2024-01-01T00:00:00Z',
  update_time: '2024-06-01T00:00:00Z',
  license: 'MIT',
}

export const MOCK_INSTALLED_PACKS: ManagerComponents['schemas']['InstalledPacksResponse'] =
  {
    'test-pack-a': {
      ver: '1.0.0',
      cnr_id: 'test-pack-a',
      enabled: true,
    },
    'test-pack-c': {
      ver: '0.5.0',
      cnr_id: 'test-pack-c',
      enabled: false,
    },
  }

const MOCK_HIT_A: Partial<AlgoliaNodePack> = {
  ...algoliaHit(MOCK_PACK_A),
  repository_url: 'https://github.com/test/pack-a',
  comfy_nodes: ['TestNodeA1', 'TestNodeA2'],
  create_time: '2024-01-01T00:00:00Z',
  update_time: '2024-06-01T00:00:00Z',
  license: 'MIT',
  tags: ['image', 'processing'],
}

const MOCK_HIT_B: Partial<AlgoliaNodePack> = {
  ...algoliaHit(MOCK_PACK_B),
  repository_url: 'https://github.com/test/pack-b',
  comfy_nodes: ['TestNodeB1'],
  create_time: '2024-02-01T00:00:00Z',
  update_time: '2024-07-01T00:00:00Z',
  license: 'Apache-2.0',
  tags: ['video', 'generation'],
}

const MOCK_HIT_C: Partial<AlgoliaNodePack> = {
  ...algoliaHit(MOCK_PACK_C),
  repository_url: 'https://github.com/test/pack-c',
  comfy_nodes: ['TestNodeC1'],
  create_time: '2024-03-01T00:00:00Z',
  update_time: '2024-05-01T00:00:00Z',
  license: 'MIT',
}

export const MOCK_ALGOLIA_RESPONSE = {
  results: [
    {
      hits: [MOCK_HIT_A, MOCK_HIT_B, MOCK_HIT_C],
      nbHits: 3,
      page: 0,
      nbPages: 1,
      hitsPerPage: 20,
    },
  ],
}

export const MOCK_ALGOLIA_PACK_B_ONLY = {
  results: [
    {
      hits: [MOCK_HIT_B],
      nbHits: 1,
      page: 0,
      nbPages: 1,
      hitsPerPage: 20,
    },
  ],
}

export const MOCK_ALGOLIA_EMPTY = {
  results: [
    {
      hits: [],
      nbHits: 0,
      page: 0,
      nbPages: 0,
      hitsPerPage: 20,
    },
  ],
}

export const SIZING_PACKS: RegistryComponents['schemas']['Node'][] = Array.from(
  { length: 24 },
  (_, index) => ({
    id: `sizing-pack-${index}`,
    name: `Sizing Pack ${index}`,
    description: 'Pack used to fill the results grid',
    downloads: 1000 - index,
    status: 'NodeStatusActive',
    publisher: { id: 'sizing-publisher', name: 'Sizing Publisher' },
    latest_version: { version: '1.0.0', status: 'NodeVersionStatusActive' },
    repository: `https://github.com/test/sizing-pack-${index}`,
  }),
)

export const SIZING_HITS: Partial<AlgoliaNodePack>[] = SIZING_PACKS.map(
  (pack, index) => ({
    ...algoliaHit(pack),
    repository_url: pack.repository,
    comfy_nodes: [`SizingNode${index}`],
    create_time: '2024-01-01T00:00:00Z',
    update_time: '2024-06-01T00:00:00Z',
    license: 'MIT',
  }),
)

export const registryListResponse = {
  total: 3,
  nodes: [MOCK_PACK_A, MOCK_PACK_B, MOCK_PACK_C],
  page: 1,
  limit: 64,
  totalPages: 1,
} satisfies RegistryOperations['listAllNodes']['responses'][200]['content']['application/json'] &
  RegistryOperations['searchNodes']['responses'][200]['content']['application/json']
