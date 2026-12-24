import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'

import {
  useBuiltinSkillCatalogStatus,
  useSkillCatalogStatus,
} from './useSkillCatalogStatus'

const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock(import('@/scripts/api'))

beforeEach(() => {
  distribution.isCloud = false
})

describe('useSkillCatalogStatus', () => {
  it.for([
    { when: 'nothing was requested yet', state: {}, status: 'loading' },
    {
      when: 'the first listing is in flight',
      state: { loading: true },
      status: 'loading',
    },
    {
      when: 'a refresh is in flight after a confirmed listing',
      state: { loading: true, catalogConfirmed: true },
      status: 'empty',
    },
    {
      when: 'a confirmed listing is empty',
      state: { catalogConfirmed: true },
      status: 'empty',
    },
    {
      when: 'the listing failed',
      state: { loadFailed: true },
      status: 'failed',
    },
    {
      when: 'a refresh failed after a confirmed listing',
      state: { catalogConfirmed: true, loadFailed: true },
      status: 'failed',
    },
    {
      when: 'refused with a reason by the loopback-only fence',
      state: {
        loadFailed: true,
        loopbackRefused: true,
        loadFailureReason: 'Open 127.0.0.1',
      },
      status: 'refused',
    },
    {
      when: 'refused without a reason by the loopback-only fence',
      state: { loadFailed: true, loopbackRefused: true },
      status: 'refused',
    },
  ] as const)('is $status when $when', ({ state, status }) => {
    Object.assign(useSkillPacksStore(), state)

    expect(useSkillCatalogStatus().value).toBe(status)
  })

  it('has no status once there are skills', () => {
    useSkillPacksStore().upsertPack({
      id: 'pack-1',
      name: 'portrait',
      description: 'Compose a portrait',
      body: 'Keep the subject sharp',
      body_hash: 'abc',
      created_at: '2026-08-22T00:00:00Z',
      updated_at: '2026-08-22T00:00:00Z',
    })

    expect(useSkillCatalogStatus().value).toBeUndefined()
  })
})

describe('useBuiltinSkillCatalogStatus', () => {
  it.for([
    { when: 'nothing was requested yet', state: {}, status: undefined },
    {
      when: 'the first listing was requested',
      state: { catalogRequested: true },
      status: 'loading',
    },
    {
      when: 'the first listing is in flight',
      state: { loading: true },
      status: 'loading',
    },
    {
      when: 'a refresh is in flight after a confirmed empty listing',
      state: { loading: true, catalogConfirmed: true },
      status: undefined,
    },
    {
      when: 'the backend answered 404',
      state: { routesAvailable: false, catalogRequested: true },
      status: undefined,
    },
    {
      when: 'a confirmed listing is empty',
      state: { catalogConfirmed: true },
      status: undefined,
    },
    {
      when: 'the listing failed',
      state: { loadFailed: true },
      status: 'failed',
    },
    {
      when: 'the listing was refused by the loopback-only fence',
      state: { loadFailed: true, loopbackRefused: true },
      status: 'refused',
    },
  ] as const)('is $status when $when', ({ state, status }) => {
    Object.assign(useBuiltinSkillsStore(), state)

    expect(useBuiltinSkillCatalogStatus().value).toBe(status)
  })

  it('omits Comfy refusal status when user skills already surface the loopback refusal, but keeps generic failures', () => {
    Object.assign(useSkillPacksStore(), {
      loadFailed: true,
      loopbackRefused: true,
      loadFailureReason: 'Open 127.0.0.1',
    })
    const builtinSkills = useBuiltinSkillsStore()
    builtinSkills.loadFailed = true
    builtinSkills.loopbackRefused = true
    builtinSkills.loadFailureReason = 'Open 127.0.0.1'

    expect(useBuiltinSkillCatalogStatus().value).toBeUndefined()

    builtinSkills.loopbackRefused = false
    builtinSkills.loadFailureReason = undefined

    expect(useBuiltinSkillCatalogStatus().value).toBe('failed')
  })

  it('keeps Comfy refusal status when user skills retain cached packs and hide the user refusal status', () => {
    const skillPacks = useSkillPacksStore()
    skillPacks.upsertPack({
      id: 'pack-1',
      name: 'portrait',
      description: 'Compose a portrait',
      body: 'Keep the subject sharp',
      body_hash: 'abc',
      created_at: '2026-08-22T00:00:00Z',
      updated_at: '2026-08-22T00:00:00Z',
    })
    Object.assign(skillPacks, {
      loadFailed: true,
      loopbackRefused: true,
      loadFailureReason: 'Open 127.0.0.1',
    })
    Object.assign(useBuiltinSkillsStore(), {
      loadFailed: true,
      loopbackRefused: true,
      loadFailureReason: 'Open 127.0.0.1',
    })

    expect(useSkillCatalogStatus().value).toBeUndefined()
    expect(useBuiltinSkillCatalogStatus().value).toBe('refused')
  })

  it('has no status when visible built-in skills exist or all built-in skills are shadowed on cloud', () => {
    distribution.isCloud = true
    const builtinSkills = useBuiltinSkillsStore()
    builtinSkills.skills = [
      { name: 'product-ad', description: 'Built-in product ad' },
    ]
    builtinSkills.catalogConfirmed = true

    expect(useBuiltinSkillCatalogStatus().value).toBeUndefined()

    useSkillPacksStore().upsertPack({
      id: 'pack-1',
      name: 'product-ad',
      description: 'User product ad',
      body: 'User body',
      body_hash: 'abc',
      created_at: '2026-08-22T00:00:00Z',
      updated_at: '2026-08-22T00:00:00Z',
    })

    expect(useBuiltinSkillCatalogStatus().value).toBeUndefined()
  })
})
