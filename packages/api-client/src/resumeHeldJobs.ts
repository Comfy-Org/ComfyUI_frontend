import type {
  BudgetHeldJobNotResumed,
  BudgetHeldJobsResumeRequest
} from '@comfyorg/ingest-types'
import { zBudgetHeldJobsResumeResult } from '@comfyorg/ingest-types/zod'
import { chunk } from 'es-toolkit'

const RESUME_BATCH_LIMIT = 100

interface HeldJobsResumed {
  resumed: string[]
  not_resumed: BudgetHeldJobNotResumed[]
}

/** What one resume run moved and left held, or why the server refused it. */
export type HeldJobsResumeOutcome =
  | ({ ok: true } & HeldJobsResumed)
  | { ok: false; reason: 'rejected' | 'malformed'; status: number }

async function postResume(
  fetchApi: (url: string, init?: RequestInit) => Promise<Response>,
  body: BudgetHeldJobsResumeRequest
) {
  const res = await fetchApi('/billing/budgets/held-jobs/resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!res.ok) {
    return { ok: false, reason: 'rejected', status: res.status } as const
  }
  const parsed = zBudgetHeldJobsResumeResult.safeParse(
    await res.json().catch(() => undefined)
  )
  return parsed.success
    ? ({ ok: true, ...parsed.data } as const)
    : ({ ok: false, reason: 'malformed', status: res.status } as const)
}

/**
 * Resumes the given held jobs, or with no ids every held job the caller may
 * resume, following `next_cursor` while `more_held`.
 */
export async function resumeHeldJobs(
  fetchApi: (url: string, init?: RequestInit) => Promise<Response>,
  jobIds?: string[]
): Promise<HeldJobsResumeOutcome> {
  const pages: HeldJobsResumed[] = []

  if (jobIds?.length) {
    for (const ids of chunk(jobIds, RESUME_BATCH_LIMIT)) {
      const page = await postResume(fetchApi, { job_ids: ids })
      if (!page.ok) return page
      pages.push(page)
    }
  } else {
    let cursor: string | undefined
    do {
      const page = await postResume(fetchApi, cursor ? { cursor } : {})
      if (!page.ok) return page
      pages.push(page)
      cursor = page.more_held ? page.next_cursor : undefined
    } while (cursor)
  }

  return {
    ok: true,
    resumed: pages.flatMap((page) => page.resumed),
    not_resumed: pages.flatMap((page) => page.not_resumed)
  }
}
