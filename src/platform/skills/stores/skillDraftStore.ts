import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { z } from 'zod'

import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import { isIdentityTransition } from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

const zSkillDraftFields = z.object({
  name: z.string(),
  description: z.string(),
  body: z.string(),
})

const zSkillDrafts = z.object({
  edits: z.record(z.string(), zSkillDraftFields),
})

export type SkillDraftFields = z.infer<typeof zSkillDraftFields>
type SkillDrafts = z.infer<typeof zSkillDrafts>

export function sameDraftFields(
  a: SkillDraftFields,
  b: SkillDraftFields,
): boolean {
  return (
    a.name === b.name && a.description === b.description && a.body === b.body
  )
}

function editKey(name: string): string {
  return `skill:${name}`
}

function emptyDrafts(): SkillDrafts {
  return { edits: {} }
}

function hasLegacyNewSkillDraft(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    'newSkill' in raw &&
    raw.newSkill !== null
  )
}

function writeDrafts(scope: string, drafts: SkillDrafts): void {
  const key = StorageKeys.agentSkillDrafts(scope)
  const saved =
    Object.keys(drafts.edits).length === 0
      ? safeLocalStorage.remove(key).ok
      : safeLocalStorage.setItem(
          key,
          JSON.stringify({ newSkill: null, edits: drafts.edits }),
        ) === 'ok'
  if (!saved) console.warn('Failed to persist the skill draft')
}

function readDrafts(scope: string): SkillDrafts {
  const stored = safeLocalStorage.getItem(StorageKeys.agentSkillDrafts(scope))
  if (!stored) return emptyDrafts()
  try {
    const raw: unknown = JSON.parse(stored)
    const parsed = zSkillDrafts.safeParse(raw)
    if (!parsed.success) return emptyDrafts()
    if (hasLegacyNewSkillDraft(raw) && !isIdentityTransition()) {
      writeDrafts(scope, parsed.data)
    }
    return parsed.data
  } catch {
    return emptyDrafts()
  }
}

export const useSkillDraftStore = defineStore('skillDrafts', () => {
  const skills = useSkillPacksStore()
  const drafts = ref(readDrafts(skills.scope))

  watch(
    () => skills.scope,
    (scope) => {
      drafts.value = readDrafts(scope)
    },
    { flush: 'sync' },
  )

  function editDraftFor(name: string): SkillDraftFields | undefined {
    const key = editKey(name)
    return Object.hasOwn(drafts.value.edits, key)
      ? drafts.value.edits[key]
      : undefined
  }

  function setDraft(
    scope: string,
    name: string,
    fields: SkillDraftFields | null,
  ): void {
    if (fields && isIdentityTransition()) return
    const next = readDrafts(scope)
    if (fields) next.edits[editKey(name)] = fields
    else delete next.edits[editKey(name)]
    writeDrafts(scope, next)
    if (scope === skills.scope) drafts.value = next
  }

  function clearDraftIfUnchanged(
    scope: string,
    name: string,
    submitted: SkillDraftFields,
  ): void {
    const next = readDrafts(scope)
    const key = editKey(name)
    const stored = Object.hasOwn(next.edits, key) ? next.edits[key] : undefined
    if (stored && sameDraftFields(stored, submitted)) {
      delete next.edits[key]
      writeDrafts(scope, next)
    }
    if (scope === skills.scope) drafts.value = next
  }

  return { editDraftFor, setDraft, clearDraftIfUnchanged }
})
