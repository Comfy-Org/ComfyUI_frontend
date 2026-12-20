import type { Page, Request, Response } from '@playwright/test'

import type {
  ActivePathPointer,
  DraftIndexV2,
  DraftPayloadV2,
  OpenPathsPointer,
} from '@/platform/workflow/persistence/base/draftTypes'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

const CUSTOM_NODE_BLANK_WORKFLOW_PATH =
  'workflows/Custom Nodes E2E Blank Workflow.json'
const CUSTOM_NODE_BLANK_GRAPH: ComfyWorkflowJSON = {
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

export async function installCustomNodeBlankStartup(page: Page): Promise<void> {
  const workspaceId = 'personal'
  const path = CUSTOM_NODE_BLANK_WORKFLOW_PATH
  const draftKey = StorageKeys.draftKey(path)
  const updatedAt = Date.now()
  const index: DraftIndexV2 = {
    v: 2,
    updatedAt,
    order: [draftKey],
    entries: {
      [draftKey]: {
        path,
        name: 'Custom Nodes E2E Blank Workflow.json',
        isTemporary: true,
        updatedAt,
      },
    },
  }
  const payload: DraftPayloadV2 = {
    data: JSON.stringify(CUSTOM_NODE_BLANK_GRAPH),
    updatedAt,
  }
  const active: ActivePathPointer = { workspaceId, path }
  const open: OpenPathsPointer = {
    workspaceId,
    paths: [path],
    activeIndex: 0,
  }
  const entries = [
    [StorageKeys.draftIndex(workspaceId), JSON.stringify(index)],
    [StorageKeys.draftPayload(path, workspaceId), JSON.stringify(payload)],
    [StorageKeys.lastActivePath(workspaceId), JSON.stringify(active)],
    [StorageKeys.lastOpenPaths(workspaceId), JSON.stringify(open)],
  ]
  await page.addInitScript((entries) => {
    for (const [key, value] of entries) localStorage.setItem(key, value)
  }, entries)
}

function throwCollectedErrors(errors: readonly unknown[]): void {
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1)
    throw new AggregateError(errors, 'test and fixture teardown failed')
}

export async function runWithCollectedCleanup(
  run: () => Promise<void>,
  cleanups: readonly (() => Promise<void>)[],
): Promise<void> {
  const errors: unknown[] = []
  try {
    await run()
  } catch (error) {
    errors.push(error)
  }
  for (const cleanup of cleanups) {
    try {
      await cleanup()
    } catch (error) {
      errors.push(error)
    }
  }
  throwCollectedErrors(errors)
}

export const customNodeSuiteSettings = {
  'Comfy.TutorialCompleted': true,
  'Comfy.Workflow.Persist': true,
  'Comfy.RightSidePanel.ShowErrorsTab': true,
}

export function onPromptIdResponse(
  page: Page,
  handle: (
    promptId: string | undefined,
    body: unknown,
    status: number,
    sequence: number,
  ) => void,
): { detach: () => void; settled: () => Promise<void> } {
  const parsing = new Set<Promise<void>>()
  let sequence = 0
  const listener = (response: Response) => {
    if (response.request().method() !== 'POST') return
    if (!new URL(response.url()).pathname.endsWith('/prompt')) return
    const responseSequence = ++sequence
    parsing.add(
      response
        .json()
        .then((body: unknown) => {
          const id = (body as { prompt_id?: unknown } | null)?.prompt_id
          handle(
            typeof id === 'string' ? id : undefined,
            body,
            response.status(),
            responseSequence,
          )
        })
        .catch(() => {
          if (response.status() >= 400)
            handle(undefined, undefined, response.status(), responseSequence)
        }),
    )
  }
  page.on('response', listener)
  return {
    detach: () => page.off('response', listener),
    settled: async () => {
      await Promise.allSettled(parsing)
    },
  }
}

interface PromptLedger {
  ids: Set<string>
  settled: () => Promise<void>
  submissions: number
}

function isPromptPost(request: Request): boolean {
  return (
    request.method() === 'POST' &&
    new URL(request.url()).pathname.endsWith('/prompt')
  )
}

const promptLedgers = new WeakMap<Page, PromptLedger>()

export function trackSubmittedPrompts(page: Page): void {
  if (promptLedgers.has(page)) return
  const ids = new Set<string>()
  const ledger: PromptLedger = { ids, settled: async () => {}, submissions: 0 }
  page.on('request', (request) => {
    if (isPromptPost(request)) ledger.submissions++
  })
  const { settled } = onPromptIdResponse(page, (promptId) => {
    if (promptId !== undefined) ids.add(promptId)
  })
  ledger.settled = settled
  promptLedgers.set(page, ledger)
}

export async function submittedPromptCount(page: Page): Promise<number> {
  const ledger = promptLedgers.get(page)
  if (!ledger)
    throw new Error(
      'submittedPromptCount: no prompt ledger for this page - call trackSubmittedPrompts(page) in beforeEach',
    )
  await ledger.settled()
  return ledger.submissions
}

interface QueueIds {
  running: string[]
  pending: string[]
}

export function ownedQueueEntries(
  queue: QueueIds,
  ownedIds: ReadonlySet<string>,
): QueueIds {
  return {
    running: queue.running.filter((id) => ownedIds.has(id)),
    pending: queue.pending.filter((id) => ownedIds.has(id)),
  }
}

function readQueueIds(page: Page): Promise<QueueIds> {
  return page.evaluate(async () => {
    const { Running, Pending } = await window.app!.api.getQueue({
      throwOnError: true,
    })
    return {
      running: Running.map((job) => job.id),
      pending: Pending.map((job) => job.id),
    }
  })
}

function sleep(page: Page): Promise<unknown> {
  return page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)))
}

export async function drainBackendToIdle(
  page: Page,
  budgetMs = 150_000,
): Promise<number> {
  const ledger = promptLedgers.get(page)
  if (!ledger)
    throw new Error(
      'drainBackendToIdle: no prompt ledger for this page - call trackSubmittedPrompts(page) in beforeEach',
    )
  await ledger.settled()
  if (ledger.ids.size === 0) return 0

  const deadline = Date.now() + budgetMs
  let owned = ownedQueueEntries(await readQueueIds(page), ledger.ids)
  while (owned.running.length + owned.pending.length > 0) {
    await page.evaluate(async ({ running, pending }) => {
      for (const id of running) await window.app!.api.interrupt(id)
      for (const id of pending) await window.app!.api.deleteItem('queue', id)
    }, owned)
    if (Date.now() >= deadline) return 1
    await sleep(page)
    owned = ownedQueueEntries(await readQueueIds(page), ledger.ids)
  }
  return 0
}

export async function waitForQueueQuiet(
  page: Page,
  budgetMs: number,
): Promise<number> {
  const depth = async () => {
    const { running, pending } = await readQueueIds(page)
    return running.length + pending.length
  }
  const deadline = Date.now() + budgetMs
  let remaining = await depth()
  while (remaining !== 0 && Date.now() < deadline) {
    await sleep(page)
    remaining = await depth()
  }
  return remaining === 0 ? 0 : 1
}
