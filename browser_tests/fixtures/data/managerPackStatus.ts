import type { components as ManagerComponents } from '@comfyorg/api-client/generatedManagerTypes'
import type {
  components as RegistryComponents,
  operations as RegistryOperations,
} from '@comfyorg/registry-types'

import type { AlgoliaNodePack } from '@/types/algoliaTypes'

export const FLAGGED_PACK_ID = 'flagged-pack'
export const BANNED_PACK_ID = 'banned-pack'
export const VERIFIED_PACK_ID = 'verified-pack'

export const FLAGGED_PACK: RegistryComponents['schemas']['Node'] = {
  id: FLAGGED_PACK_ID,
  name: 'Flagged Pack',
  description: 'A pack whose newest version tripped a scanner rule',
  downloads: 1200,
  status: 'NodeStatusActive',
  publisher: { id: 'flagged-publisher', name: 'Flagged Publisher' },
  latest_version: { version: '1.1.0', status: 'NodeVersionStatusFlagged' },
  repository: 'https://github.com/test/flagged-pack',
}

export const BANNED_PACK: RegistryComponents['schemas']['Node'] = {
  id: BANNED_PACK_ID,
  name: 'Banned Pack',
  description: 'A pack a reviewer rejected',
  downloads: 40,
  status: 'NodeStatusBanned',
  publisher: { id: 'banned-publisher', name: 'Banned Publisher' },
  latest_version: { version: '0.9.0', status: 'NodeVersionStatusBanned' },
  repository: 'https://github.com/test/banned-pack',
}

export const VERIFIED_PACK: RegistryComponents['schemas']['Node'] = {
  id: VERIFIED_PACK_ID,
  name: 'Verified Pack',
  description: 'A pack installed at a release that passed review',
  downloads: 300,
  status: 'NodeStatusActive',
  publisher: { id: 'verified-publisher', name: 'Verified Publisher' },
  latest_version: { version: '2.0.0', status: 'NodeVersionStatusFlagged' },
  repository: 'https://github.com/test/verified-pack',
}

export const INSTALLED_VERSIONS: RegistryComponents['schemas']['NodeVersion'][] =
  [
    {
      node_id: VERIFIED_PACK_ID,
      version: '1.0.0',
      status: 'NodeVersionStatusActive',
    },
    {
      node_id: FLAGGED_PACK_ID,
      version: '1.1.0',
      status: 'NodeVersionStatusFlagged',
    },
    {
      node_id: BANNED_PACK_ID,
      version: '0.9.0',
      status: 'NodeVersionStatusBanned',
    },
  ]

export const MOCK_INSTALLED_PACKS: ManagerComponents['schemas']['InstalledPacksResponse'] =
  {
    [FLAGGED_PACK_ID]: { ver: '1.1.0', cnr_id: FLAGGED_PACK_ID, enabled: true },
    [BANNED_PACK_ID]: { ver: '0.9.0', cnr_id: BANNED_PACK_ID, enabled: true },
    [VERIFIED_PACK_ID]: {
      ver: '1.0.0',
      cnr_id: VERIFIED_PACK_ID,
      enabled: true,
    },
  }

export function algoliaHit(
  pack: RegistryComponents['schemas']['Node'],
): Partial<AlgoliaNodePack> {
  return {
    objectID: pack.id,
    id: pack.id,
    name: pack.name,
    description: pack.description,
    publisher_id: pack.publisher?.id,
    total_install: pack.downloads,
    latest_version: pack.latest_version?.version,
    latest_version_status: pack.latest_version?.status,
    status: pack.status,
    comfy_nodes: [],
  }
}

export const MOCK_ALGOLIA_RESPONSE = {
  results: [
    {
      hits: [
        algoliaHit(FLAGGED_PACK),
        algoliaHit(BANNED_PACK),
        algoliaHit(VERIFIED_PACK),
      ],
      nbHits: 3,
      page: 0,
      nbPages: 1,
      hitsPerPage: 20,
    },
  ],
}

export const registryListResponse = {
  total: 3,
  nodes: [FLAGGED_PACK, BANNED_PACK, VERIFIED_PACK],
  page: 1,
  limit: 64,
  totalPages: 1,
} satisfies RegistryOperations['listAllNodes']['responses'][200]['content']['application/json'] &
  RegistryOperations['searchNodes']['responses'][200]['content']['application/json']

export const emptyComfyNodes = {
  comfy_nodes: [],
  totalNumberOfPages: 0,
} satisfies RegistryOperations['ListComfyNodes']['responses'][200]['content']['application/json']
