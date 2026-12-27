import type {
  BudgetHeldJobNotResumed,
  BudgetHeldJobsResumeRequest,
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
  | ({
      ok: false
      reason: 'rejected' | 'malformed' | 'unreachable'
      status: number
    } & HeldJobsResumed)

type FetchApi = (url: string, init?: RequestInit) => Promise<Response>

async function postResume(
  fetchApi: FetchApi,
  body: BudgetHeldJobsResumeRequest,
) {
  const res = await fetchApi('/billing/budgets/held-jobs/resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => undefined)
  if (!res) return { ok: false, reason: 'unreachable', status: 0 } as const
  if (!res.ok) {
    return { ok: false, reason: 'rejected', status: res.status } as const
  }
  const parsed = zBudgetHeldJobsResumeResult.safeParse(
    await res.json().catch(() => undefined),
  )
  return parsed.success
    ? ({ ok: true, ...parsed.data } as const)
    : ({ ok: false, reason: 'malformed', status: res.status } as const)
}

type ResumePage = Awaited<ReturnType<typeof postResume>>

async function* pagesForIds(fetchApi: FetchApi, jobIds: string[]) {
  for (const ids of chunk(jobIds, RESUME_BATCH_LIMIT)) {
    yield await postResume(fetchApi, { job_ids: ids })
  }
}

async function* pagesForAllHeld(fetchApi: FetchApi) {
  let cursor: string | undefined
  do {
    const page = await postResume(fetchApi, cursor ? { cursor } : {})
    yield page
    cursor = page.ok && page.more_held ? page.next_cursor : undefined
  } while (cursor)
}

async function collectPages(
  pages: AsyncIterable<ResumePage>,
): Promise<HeldJobsResumeOutcome> {
  const resumedPages: HeldJobsResumed[] = []
  const completed = () => ({
    resumed: resumedPages.flatMap((page) => page.resumed),
    not_resumed: resumedPages.flatMap((page) => page.not_resumed),
  })
  for await (const page of pages) {
    if (!page.ok) return { ...page, ...completed() }
    resumedPages.push(page)
  }
  return { ok: true, ...completed() }
}

/**
 * Resumes the given held jobs, or with no ids every held job the caller may
 * resume, following `next_cursor` while `more_held`.
 */
export function resumeHeldJobs(
  fetchApi: FetchApi,
  jobIds?: string[],
): Promise<HeldJobsResumeOutcome> {
  return collectPages(
    jobIds?.length ? pagesForIds(fetchApi, jobIds) : pagesForAllHeld(fetchApi),
  )
}
