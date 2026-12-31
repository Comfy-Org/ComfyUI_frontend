import { assert, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import { prepareWorkflowLogoutTransition } from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

import { useSkillDraftStore } from './skillDraftStore'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))

const zPreviousBuildDraftFields = z.object({
  name: z.string(),
  description: z.string(),
  body: z.string(),
})

const zPreviousBuildDrafts = z.object({
  newSkill: zPreviousBuildDraftFields.nullable(),
  edits: z.record(z.string(), zPreviousBuildDraftFields),
})

const PORTRAIT = {
  name: 'portrait',
  description: 'Compose a portrait',
  body: 'Keep the subject sharp',
}
const LANDSCAPE = {
  name: 'landscape',
  description: 'Compose a wide landscape',
  body: 'Use a wide lens',
}

describe('skillDraftStore', () => {
  it('keeps one edit draft per skill', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()

    drafts.setDraft(skills.scope, 'landscape', LANDSCAPE)

    expect(drafts.editDraftFor('landscape')).toEqual(LANDSCAPE)
    expect(drafts.editDraftFor('portrait')).toBeUndefined()
  })

  it('keeps a newer draft that another window wrote when clearing the submitted one', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope
    drafts.setDraft(scope, 'portrait', PORTRAIT)
    localStorage.setItem(
      StorageKeys.agentSkillDrafts(scope),
      JSON.stringify({
        newSkill: null,
        edits: {
          'skill:portrait': { ...PORTRAIT, body: 'Edited in another window' },
        },
      }),
    )

    drafts.clearDraftIfUnchanged(scope, 'portrait', PORTRAIT)

    expect(drafts.editDraftFor('portrait')?.body).toBe(
      'Edited in another window',
    )
    expect(localStorage.getItem(StorageKeys.agentSkillDrafts(scope))).toContain(
      'Edited in another window',
    )
  })

  it('clears the matching submitted edit draft from memory and storage', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    drafts.setDraft(skills.scope, 'portrait', PORTRAIT)

    drafts.clearDraftIfUnchanged(skills.scope, 'portrait', PORTRAIT)

    expect(drafts.editDraftFor('portrait')).toBeUndefined()
    expect(
      localStorage.getItem(StorageKeys.agentSkillDrafts(skills.scope)),
    ).toBeNull()
  })

  it('keeps the draft for this session and warns when storage rejects the write', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()

    drafts.setDraft(skills.scope, 'portrait', PORTRAIT)

    expect(drafts.editDraftFor('portrait')).toEqual(PORTRAIT)
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      'Failed to persist the skill draft',
    )
  })

  it.for(['landscape', '__proto__', 'constructor', 'toString'])(
    'reads back the edit draft of a skill named %s from storage',
    (name) => {
      const skills = useSkillPacksStore()
      const drafts = useSkillDraftStore()
      const scope = skills.scope
      drafts.setDraft(scope, name, { ...LANDSCAPE, name })

      skills.scope = 'another-account'
      skills.scope = scope

      expect(drafts.editDraftFor(name)).toEqual({ ...LANDSCAPE, name })
    },
  )

  it.for(['__proto__', 'constructor', 'toString'])(
    'has no edit draft for a skill named %s that was never edited',
    (name) => {
      const drafts = useSkillDraftStore()

      expect(drafts.editDraftFor(name)).toBeUndefined()
    },
  )

  it('removes the stored entry once the last draft is cleared', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    drafts.setDraft(skills.scope, 'portrait', PORTRAIT)
    drafts.setDraft(skills.scope, 'landscape', LANDSCAPE)

    drafts.setDraft(skills.scope, 'portrait', null)
    expect(
      localStorage.getItem(StorageKeys.agentSkillDrafts(skills.scope)),
    ).not.toBeNull()
    drafts.setDraft(skills.scope, 'landscape', null)

    expect(drafts.editDraftFor('portrait')).toBeUndefined()
    expect(drafts.editDraftFor('landscape')).toBeUndefined()
    expect(
      localStorage.getItem(StorageKeys.agentSkillDrafts(skills.scope)),
    ).toBeNull()
  })

  it('writes no draft while a sign-out is clearing storage', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const logoutFence = prepareWorkflowLogoutTransition()
    try {
      drafts.setDraft(skills.scope, 'portrait', PORTRAIT)
    } finally {
      logoutFence.release()
    }

    expect(
      localStorage.getItem(StorageKeys.agentSkillDrafts(skills.scope)),
    ).toBeNull()
    expect(drafts.editDraftFor('portrait')).toBeUndefined()
  })

  it('keeps the drafts of different scopes apart', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const firstScope = skills.scope
    drafts.setDraft(firstScope, 'portrait', PORTRAIT)

    skills.scope = 'another-account'
    expect(drafts.editDraftFor('portrait')).toBeUndefined()
    drafts.setDraft('another-account', 'landscape', LANDSCAPE)
    expect(drafts.editDraftFor('landscape')).toEqual(LANDSCAPE)

    skills.scope = firstScope
    expect(drafts.editDraftFor('portrait')).toEqual(PORTRAIT)
    expect(drafts.editDraftFor('landscape')).toBeUndefined()
  })

  it('stores a draft for an earlier scope without showing it in the current one', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const earlierScope = skills.scope
    skills.scope = 'another-account'

    drafts.setDraft(earlierScope, 'portrait', PORTRAIT)

    expect(drafts.editDraftFor('portrait')).toBeUndefined()
    skills.scope = earlierScope
    expect(drafts.editDraftFor('portrait')).toEqual(PORTRAIT)
  })

  it('prunes a persisted new-skill draft on load when there are no edit drafts', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope
    const key = StorageKeys.agentSkillDrafts(scope)
    localStorage.setItem(key, JSON.stringify({ newSkill: PORTRAIT, edits: {} }))

    skills.scope = 'another-account'
    skills.scope = scope

    expect(drafts.editDraftFor('portrait')).toBeUndefined()
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('persists edit drafts in the previous build format with newSkill set to null', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope

    drafts.setDraft(scope, 'portrait', PORTRAIT)

    const stored = localStorage.getItem(StorageKeys.agentSkillDrafts(scope))
    assert.exists(stored)
    expect(zPreviousBuildDrafts.parse(JSON.parse(stored))).toEqual({
      newSkill: null,
      edits: { 'skill:portrait': PORTRAIT },
    })
  })

  it('keeps existing edits from the previous build format when saving another edit draft', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope
    const key = StorageKeys.agentSkillDrafts(scope)
    localStorage.setItem(
      key,
      JSON.stringify({
        newSkill: null,
        edits: { 'skill:landscape': LANDSCAPE },
      }),
    )

    drafts.setDraft(scope, 'portrait', PORTRAIT)

    expect(drafts.editDraftFor('landscape')).toEqual(LANDSCAPE)
    expect(drafts.editDraftFor('portrait')).toEqual(PORTRAIT)
    const stored = localStorage.getItem(key)
    assert.exists(stored)
    expect(zPreviousBuildDrafts.parse(JSON.parse(stored))).toEqual({
      newSkill: null,
      edits: {
        'skill:landscape': LANDSCAPE,
        'skill:portrait': PORTRAIT,
      },
    })
  })

  it('does not rewrite storage on load when newSkill is already null', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope
    const key = StorageKeys.agentSkillDrafts(scope)
    localStorage.setItem(
      key,
      JSON.stringify({
        newSkill: null,
        edits: { 'skill:landscape': LANDSCAPE },
      }),
    )
    const setItem = vi.spyOn(localStorage, 'setItem')
    const removeItem = vi.spyOn(localStorage, 'removeItem')

    skills.scope = 'another-account'
    skills.scope = scope

    expect(drafts.editDraftFor('landscape')).toEqual(LANDSCAPE)
    expect(setItem).not.toHaveBeenCalled()
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('prunes a persisted new-skill draft on load while keeping edit drafts intact', () => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope
    const key = StorageKeys.agentSkillDrafts(scope)
    localStorage.setItem(
      key,
      JSON.stringify({
        newSkill: { name: 'x', description: 'y', body: 'z' },
        edits: { 'skill:portrait': PORTRAIT },
      }),
    )

    skills.scope = 'another-account'
    skills.scope = scope

    expect(drafts.editDraftFor('portrait')).toEqual(PORTRAIT)
    expect(drafts.editDraftFor('x')).toBeUndefined()
    const stored = localStorage.getItem(key)
    assert.exists(stored)
    expect(zPreviousBuildDrafts.parse(JSON.parse(stored))).toEqual({
      newSkill: null,
      edits: { 'skill:portrait': PORTRAIT },
    })
  })

  it.for([
    ['text that is not JSON', 'not json'],
    ['JSON of the wrong shape', JSON.stringify({ newSkill: 'x', edits: [] })],
  ])('ignores stored data that is %s', ([, stored]) => {
    const skills = useSkillPacksStore()
    const drafts = useSkillDraftStore()
    const scope = skills.scope
    localStorage.setItem(StorageKeys.agentSkillDrafts(scope), stored)

    skills.scope = 'another-account'
    skills.scope = scope

    expect(drafts.editDraftFor('landscape')).toBeUndefined()
  })
})
