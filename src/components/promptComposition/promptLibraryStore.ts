import { defineStore } from 'pinia'
import { ref } from 'vue'
import { z } from 'zod'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { api } from '@/scripts/api'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { PromptLibraryEntry } from './promptComposition'

const LIBRARY_FILE = 'prompt-composition/library.json'

const librarySchema = z.object({
  entries: z.array(z.object({ name: z.string().min(1), value: z.string() })),
})

type LibraryRead = { ok: true; entries: PromptLibraryEntry[] } | { ok: false }

function libraryFailed(cause: unknown, errorType: string) {
  reportError(cause, { errorType, surface: 'platform' })
  return { ok: false as const }
}

async function readLibrary(): Promise<LibraryRead> {
  try {
    const resp = await api.getUserData(LIBRARY_FILE)
    if (resp.status === 404) return { ok: true, entries: [] }
    if (resp.status !== 200)
      return libraryFailed(
        new Error(`Prompt library read failed: ${resp.status}`),
        'failure_loading_prompt_library',
      )
    const parsed = librarySchema.safeParse(await resp.json())
    return parsed.success
      ? { ok: true, entries: parsed.data.entries }
      : libraryFailed(parsed.error, 'failure_loading_prompt_library')
  } catch (cause) {
    return libraryFailed(cause, 'failure_loading_prompt_library')
  }
}

async function writeLibrary(entries: PromptLibraryEntry[]) {
  try {
    const resp = await api.storeUserData(
      LIBRARY_FILE,
      { entries },
      { overwrite: true, stringify: true, throwOnError: false },
    )
    return resp.status === 200
  } catch (cause) {
    libraryFailed(cause, 'failure_saving_prompt_library')
    return false
  }
}

type LibraryEdit = (
  entries: PromptLibraryEntry[],
) => PromptLibraryEntry[] | undefined

/** The saved variables every workflow can adopt, stored per user. */
export const usePromptLibraryStore = defineStore('promptLibrary', () => {
  const entries = ref<PromptLibraryEntry[]>([])
  let queue: Promise<unknown> = Promise.resolve()
  let loaded: Promise<void> | undefined

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task)
    queue = run.catch(() => undefined)
    return run
  }

  function load() {
    loaded ??= enqueue(async () => {
      const read = await readLibrary()
      if (read.ok) entries.value = read.entries
      else loaded = undefined
    })
    return loaded
  }

  async function change(edit: LibraryEdit, refusal: string) {
    const outcome = await enqueue(async () => {
      const read = await readLibrary()
      if (!read.ok) return 'failed'
      const next = edit(read.entries)
      if (!next) {
        entries.value = read.entries
        return 'refused'
      }
      const ok = await writeLibrary(next)
      entries.value = ok ? next : read.entries
      return ok ? 'saved' : 'failed'
    })
    if (outcome !== 'saved')
      useToast().error(t('g.error'), {
        description:
          outcome === 'refused'
            ? refusal
            : t('promptComposition.library.saveFailed'),
      })
    return outcome === 'saved'
  }

  const save = (entry: PromptLibraryEntry) =>
    change(
      (current) => [
        ...current.filter(({ name }) => name !== entry.name),
        entry,
      ],
      t('promptComposition.library.saveFailed'),
    )

  const rename = (from: string, to: string) =>
    change(
      (current) =>
        current.some(({ name }) => name === to)
          ? undefined
          : current.map((entry) =>
              entry.name === from ? { ...entry, name: to } : entry,
            ),
      t('promptComposition.library.nameTaken', { name: to }),
    )

  const remove = (name: string) =>
    change(
      (current) => current.filter((entry) => entry.name !== name),
      t('promptComposition.library.saveFailed'),
    )

  return { entries, load, save, rename, remove }
})
