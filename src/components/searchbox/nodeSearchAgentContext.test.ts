import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { fromPartial } from '@total-typescript/shoehorn'

import type { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'

import {
  nodeSearchAgentContext,
  useCanInstallNodePacks,
} from './nodeSearchAgentContext'

const distribution = vi.hoisted(() => ({ isCloud: false, isDesktop: false }))
const managerEnabled = vi.hoisted(() => ({ value: true }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  get isDesktop() {
    return distribution.isDesktop
  },
}))

vi.mock(
  import('@/platform/customNodes/manager/composables/useManagerState'),
  () => ({
    useManagerState: () =>
      fromPartial<ReturnType<typeof useManagerState>>({
        isManagerEnabled: computed(() => managerEnabled.value),
      }),
  }),
)

describe('nodeSearchAgentContext', () => {
  it('describes an empty node search as a node_search entry point', () => {
    expect(
      nodeSearchAgentContext('  ipadapter ', 'node library', {
        canInstallPacks: true,
      }),
    ).toEqual({
      entryPoint: 'node_search',
      label: 'ipadapter',
      count: 1,
      problems: [
        {
          category: 'search_no_results',
          message:
            'Searched the node library for "ipadapter" and found no matching node.',
        },
      ],
    })
  })

  it('asks for an alternative where packs cannot be installed', () => {
    expect(
      nodeSearchAgentContext('ipadapter', 'node search', {
        canInstallPacks: false,
      }),
    ).toMatchObject({ prefersAlternative: true })
  })

  it.for([
    {
      where: 'Cloud',
      isCloud: true,
      isDesktop: false,
      manager: true,
      can: false,
    },
    {
      where: 'Desktop with Manager',
      isCloud: false,
      isDesktop: true,
      manager: true,
      can: true,
    },
    {
      where: 'Desktop without Manager',
      isCloud: false,
      isDesktop: true,
      manager: false,
      can: false,
    },
    {
      where: 'local with Manager',
      isCloud: false,
      isDesktop: false,
      manager: true,
      can: true,
    },
    {
      where: 'local without Manager',
      isCloud: false,
      isDesktop: false,
      manager: false,
      can: false,
    },
  ])('lets the agent install packs on $where: $can', (setup) => {
    distribution.isCloud = setup.isCloud
    distribution.isDesktop = setup.isDesktop
    managerEnabled.value = setup.manager

    expect(useCanInstallNodePacks().value).toBe(setup.can)
  })
})
