import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'

import { useSkillDraftStore } from '@/platform/skills/stores/skillDraftStore'
import type { SkillPack } from '@/platform/skills/types'

import { useSkillDraft } from './useSkillDraft'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))

const PORTRAIT: SkillPack = {
  id: 'portrait',
  name: 'portrait',
  description: 'Compose a portrait',
  body: 'Original instructions',
  body_hash: 'hash',
  created_at: '2026-10-06T00:00:00Z',
  updated_at: '2026-10-06T00:00:00Z',
}

function openEditForm(pack: SkillPack = PORTRAIT) {
  const form = reactive({
    name: pack.name,
    description: pack.description,
    body: pack.body,
  })
  const scope = effectScope()
  const draft = scope.run(() => useSkillDraft({ pack, form }))
  return {
    form,
    settle: (submitted = { ...form }) => draft?.settle(submitted),
    close: () => scope.stop(),
  }
}

describe('useSkillDraft', () => {
  it('does not bring back a draft that a save removed after the form was closed and reopened within the save delay', async () => {
    const first = openEditForm()
    first.form.body = 'a'
    await nextTick()
    first.close()

    const second = openEditForm()
    second.settle()
    second.close()
    await vi.advanceTimersByTimeAsync(1000)

    expect(useSkillDraftStore().editDraftFor(PORTRAIT.name)).toBeUndefined()
  })

  it.for(['description', 'body'] as const)(
    'keeps newer %s when a save of older text completes',
    async (field) => {
      const submitted = {
        name: PORTRAIT.name,
        description: 'Compose a sharper portrait',
        body: 'Saved instructions',
      }
      const first = openEditForm()
      onTestFinished(first.close)
      Object.assign(first.form, submitted)
      await nextTick()
      first.close()
      const reopened = openEditForm()
      onTestFinished(reopened.close)
      reopened.form[field] = 'newer text'
      await vi.advanceTimersByTimeAsync(1000)

      first.settle(submitted)

      expect(useSkillDraftStore().editDraftFor(PORTRAIT.name)).toEqual({
        ...submitted,
        [field]: 'newer text',
      })
    },
  )

  it('writes the typed text when the page is being left before the save delay has passed', async () => {
    const form = openEditForm()
    onTestFinished(form.close)
    form.form.body = 'typed just now'
    await nextTick()

    window.dispatchEvent(new Event('pagehide'))

    expect(useSkillDraftStore().editDraftFor(PORTRAIT.name)?.body).toBe(
      'typed just now',
    )
  })
})
