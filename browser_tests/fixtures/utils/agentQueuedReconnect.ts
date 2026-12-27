import type { AgentMessage } from '@comfyorg/ingest-types'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import {
  MESSAGE_DONE_EVENT,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'
import type {
  Locator,
  Page,
  Request,
  Route,
  WebSocketRoute,
} from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'
export const RUNNING_PROMPT = 'Build a portrait workflow'
export const QUEUED_PROMPT = 'Then add an upscaler'
export const TURN_ID = '3818ba00-d772-4a3f-98c1-9312725b577d'

export type Hydration = 'ok' | '503' | 'network'
export interface TurnState {
  done: boolean
  failing: boolean
  parked: Route[] | null
  reads: number
  failedReads: number
}

export function newTurn(): TurnState {
  return {
    done: false,
    failing: false,
    parked: null,
    reads: 0,
    failedReads: 0,
  }
}

export function postedContents(posted: string[]): string[] {
  return posted.map((body) => (JSON.parse(body) as { content: string }).content)
}

export async function acceptConsentForEveryAccount(page: Page): Promise<void> {
  await page.route(`**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`, (r) =>
    r.fulfill(
      jsonRoute({
        key: AGENT_CONSENT_SETTING_ID,
        value: true,
        updated_at: '2026-09-09T00:00:00Z',
      }),
    ),
  )
}

async function answerSocketHandshakes(page: Page): Promise<void> {
  await page.routeWebSocket(/\/ws(?:\?|$)/, (ws) => {
    ws.send(
      JSON.stringify({
        type: 'status',
        data: { status: { exec_info: { queue_remaining: 0 } } },
      }),
    )
    ws.send(
      JSON.stringify({
        type: 'feature_flags',
        data: { agent: { state: 'ready' } },
      }),
    )
  })
}

export async function serveTranscript(
  page: Page,
  mode: Hydration,
  turn: TurnState,
): Promise<void> {
  await page.route('**/api/agent/threads/*/messages', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    turn.reads += 1
    if (turn.parked !== null) {
      turn.parked.push(route)
      return
    }
    if (turn.failing && !turn.done && mode !== 'ok') {
      turn.failedReads += 1
      if (mode === 'network') return route.abort('failed')
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'service unavailable' }),
      })
    }
    return route.fulfill(jsonRoute(transcriptRows(route, turn.done)))
  })
}

export function threadIdOf(route: Route): string {
  return new URL(route.request().url()).pathname.split('/').at(-2)!
}

export function transcriptRows(route: Route, done: boolean): AgentMessage[] {
  const threadId = threadIdOf(route)
  return [
    {
      id: 'user-1',
      thread_id: threadId,
      turn_id: TURN_ID,
      seq: 1,
      role: 'user',
      status: 'complete',
      content: { text: RUNNING_PROMPT },
    },
    {
      id: TURN_ID,
      thread_id: threadId,
      turn_id: TURN_ID,
      seq: 2,
      role: 'assistant',
      status: done ? 'complete' : 'streaming',
      content: { text: done ? 'Portrait workflow ready.' : '' },
    },
  ]
}

export async function dropSignInInAnotherTab(
  page: Page,
): Promise<() => Promise<void>> {
  await answerSocketHandshakes(page)
  const [key, value] = await page.evaluate(() => {
    const k =
      Object.keys(localStorage).find((k) =>
        k.startsWith('firebase:authUser:'),
      ) ?? ''
    return [k, localStorage.getItem(k) ?? '']
  })
  expect(key).not.toBe('')
  await inAnotherTab(page, (otherTab) =>
    otherTab.evaluate((k) => localStorage.removeItem(k), key),
  )
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  return () =>
    inAnotherTab(page, (otherTab) =>
      otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]),
    )
}

export const FAILED_READ_ATTEMPTS: Record<Hydration, number> = {
  ok: 0,
  '503': 3,
  network: 1,
}

export async function queueBehindRunningTurn(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  turn: TurnState,
  postedMessages: string[],
  queue: Locator,
): Promise<void> {
  await comfyPage.featureFlags.setServerFlagsPersistent({
    agent: { state: 'ready' },
  })
  await agentPanel.open()
  await serveTranscript(page, '503', turn)
  await agentPanel.sendMessage(RUNNING_PROMPT)
  await expect.poll(() => postedMessages.length).toBe(1)
  await expect(agentPanel.stopButton).toBeVisible()
  await agentPanel.composer.fill(QUEUED_PROMPT)
  await agentPanel.sendButton.click()
  await expect(queue).toContainText(QUEUED_PROMPT)
}

export const CONFIRM_ATTEMPTS = 3

export async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
}

export async function expectRemountReadSettled(
  page: Page,
  mode: Hydration,
  turn: TurnState,
  panel: Locator,
): Promise<void> {
  if (mode === 'ok') {
    await expect(panel.getByTestId('user-message-bubble')).toBeVisible()
  } else {
    await expect
      .poll(() => turn.failedReads)
      .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS[mode])
  }
  await nextFrames(page)
}

const READS_QUIET_MS = 8000

export async function expectReadsQuiet(
  turn: TurnState,
  min: number,
): Promise<void> {
  let seen = -1
  let quietSince = Date.now()
  await expect
    .poll(
      () => {
        if (turn.reads !== seen) {
          seen = turn.reads
          quietSince = Date.now()
        }
        return (
          turn.failedReads >= min && Date.now() - quietSince > READS_QUIET_MS
        )
      },
      { timeout: 60_000, intervals: [250] },
    )
    .toBe(true)
}

export interface ReadEvent {
  request: Request
  kind: 'start' | 'end'
}

function isTranscriptRead(request: Request): boolean {
  return (
    request.method() === 'GET' &&
    /\/api\/agent\/threads\/[^/]+\/messages$/.test(
      new URL(request.url()).pathname,
    )
  )
}

export function logTranscriptReads(page: Page): ReadEvent[] {
  const events: ReadEvent[] = []
  page.on('request', (request) => {
    if (isTranscriptRead(request)) events.push({ request, kind: 'start' })
  })
  const onEnd = (request: Request) => {
    if (isTranscriptRead(request)) events.push({ request, kind: 'end' })
  }
  page.on('requestfinished', onEnd)
  page.on('requestfailed', onEnd)
  return events
}

export function mostReadsInFlight(
  events: ReadonlyArray<ReadEvent>,
  initial: number,
): number {
  let inFlight = initial
  let most = initial
  for (const e of events) {
    inFlight += e.kind === 'start' ? 1 : -1
    most = Math.max(most, inFlight)
  }
  return most
}

export function cancelAnswer(status: 202 | 404 | 409) {
  return status === 202
    ? { ...jsonRoute({ status: 'cancelling' }), status }
    : {
        status,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no active turn' }),
      }
}

export async function clickStopIfShown(agentPanel: AgentPanel): Promise<void> {
  if (await agentPanel.stopButton.isVisible())
    await agentPanel.stopButton.click({ timeout: 1000 }).catch(() => {})
}

export async function stopWhileUnreadable(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  postedMessages: string[],
  cancel: 202 | 404 | 409,
): Promise<{ turn: TurnState; queue: Locator; canceled: string[] }> {
  await acceptConsentForEveryAccount(page)
  const turn = newTurn()
  const queue = agentPanel.root.getByTestId('agent-prompt-queue')
  const canceled: string[] = []
  await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
    canceled.push(new URL(route.request().url()).pathname)
    return route.fulfill(cancelAnswer(cancel))
  })
  await queueBehindRunningTurn(
    comfyPage,
    agentPanel,
    page,
    turn,
    postedMessages,
    queue,
  )
  turn.failing = true
  await dropSignInInAnotherTab(page)
  await expectRemountReadSettled(page, '503', turn, agentPanel.root)

  const failedAtStop = turn.failedReads
  await agentPanel.stopButton.click()
  await expect
    .poll(() => canceled)
    .toEqual([expect.stringContaining(`/messages/${TURN_ID}/cancel`)])
  await expect
    .poll(
      () =>
        postedMessages.length > 1 ||
        turn.failedReads - failedAtStop >=
          FAILED_READ_ATTEMPTS['503'] * CONFIRM_ATTEMPTS,
      { timeout: 60_000 },
    )
    .toBe(true)
  await nextFrames(page)
  return { turn, queue, canceled }
}

export async function expectQueueDroppedForNewAccount(
  page: Page,
  agentPanel: AgentPanel,
  queue: Locator,
  turn: TurnState,
  getAgentSocket: () => Promise<Parameters<typeof pushAgentEvent>[0]>,
): Promise<void> {
  await expect(queue).toHaveCount(0)
  await expect(agentPanel.stopButton).toBeHidden()
  turn.done = true
  turn.failing = false
  pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
  await expect(agentPanel.composer).toBeEditable()
  await nextFrames(page)
}

export const FAILED_PROMPT = 'Explain the previous result'
export const NODE_ASK_PROMPT = 'Explain this node'

export async function askNode(comfyPage: ComfyPage, page: Page): Promise<void> {
  const [node] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
  await node.centerOnNode()
  await node.click('title')
  await page
    .getByTestId('selection-toolbox')
    .getByRole('button', { name: enMessages.agent.nodeAsk.button, exact: true })
    .click()
  const input = page.getByRole('textbox', {
    name: enMessages.agent.nodeAsk.placeholder,
  })
  await input.fill(NODE_ASK_PROMPT)
  await input.press('Enter')
}

export async function remountIntoOutage(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  turn: TurnState,
  postedMessages: string[],
  queue: Locator,
): Promise<void> {
  await queueBehindRunningTurn(
    comfyPage,
    agentPanel,
    page,
    turn,
    postedMessages,
    queue,
  )
  turn.failing = true
  await dropSignInInAnotherTab(page)
  await expectRemountReadSettled(page, '503', turn, agentPanel.root)
  await expect(queue).toContainText(QUEUED_PROMPT)
}

export function doneFrameFor(messageId: string): typeof MESSAGE_DONE_EVENT {
  return {
    ...MESSAGE_DONE_EVENT,
    data: { ...MESSAGE_DONE_EVENT.data, message_id: messageId },
  } as typeof MESSAGE_DONE_EVENT
}

export async function expectHeldUntilMatchingCompletion(
  agentPanel: AgentPanel,
  turn: TurnState,
  postedMessages: string[],
  queue: Locator,
  getAgentSocket: () => Promise<Parameters<typeof pushAgentEvent>[0]>,
): Promise<void> {
  pushAgentEvent(await getAgentSocket(), doneFrameFor('other-turn'))
  await expectReadsQuiet(turn, 3)
  await expect(queue).toContainText(QUEUED_PROMPT)
  await expect(agentPanel.stopButton).toBeVisible()
  expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
  pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
  await expect
    .poll(() => postedContents(postedMessages))
    .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
  await expect(queue).toHaveCount(0)
  await expect(agentPanel.stopButton).toBeVisible()
  turn.done = true
  pushAgentEvent(await getAgentSocket(), doneFrameFor(TURN_ID + '-2'))
  await expect(agentPanel.stopButton).toBeHidden()
}

export const OTHER_TURN_ID = '6f1d2c8e-0b7a-4c55-9e3f-2a4b6c8d0e1f'
export const OTHER_THREAD_ID = '0c9b8a7f-6e5d-4c3b-a291-807f6e5d4c3b'

export function doneFrame(swap: { thread_id?: string; message_id?: string }) {
  return {
    ...MESSAGE_DONE_EVENT,
    data: { ...MESSAGE_DONE_EVENT.data, ...swap },
  } as typeof MESSAGE_DONE_EVENT
}

export async function heldThenClosed(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  postedMessages: string[],
  agentSocketTracker: { current: () => WebSocketRoute | undefined },
) {
  await acceptConsentForEveryAccount(page)
  const turn = newTurn()
  const queue = agentPanel.root.getByTestId('agent-prompt-queue')
  const threadIds = new Set<string>()
  page.on('request', (request) => {
    const match = /\/api\/agent\/threads\/([^/]+)\/messages$/.exec(
      new URL(request.url()).pathname,
    )
    if (match && request.method() === 'GET') threadIds.add(match[1])
  })
  await queueBehindRunningTurn(
    comfyPage,
    agentPanel,
    page,
    turn,
    postedMessages,
    queue,
  )
  turn.failing = true
  await dropSignInInAnotherTab(page)
  await expectRemountReadSettled(page, '503', turn, agentPanel.root)
  await expectReadsQuiet(
    turn,
    FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
  )
  await expect(queue).toContainText(QUEUED_PROMPT)
  expect([...threadIds]).toEqual([MESSAGE_DONE_EVENT.data.thread_id])

  const socket = agentSocketTracker.current()
  expect(socket).toBeDefined()
  await agentPanel.close()
  await expect(agentPanel.root).toBeHidden()
  await nextFrames(page)
  expect(agentSocketTracker.current()).toBe(socket)
  return { turn, queue, socket: socket! }
}

export async function reopenUnreadable(
  agentPanel: AgentPanel,
  turn: TurnState,
): Promise<void> {
  expect(turn.failing && !turn.done).toBe(true)
  await agentPanel.open()
  await expectReadsQuiet(turn, 0)
}

export const NEWER_PROMPT = 'Make it black and white'
export const NEWER_TURN_ID = '9a6c3e1f-2b4d-4f80-8c7e-5d1a0b3f6e29'
export const HELD_THREAD_ID = (MESSAGE_DONE_EVENT.data as { thread_id: string })
  .thread_id

export function endedRows(
  route: Route,
  status: 'complete' | 'error',
  newerRunning: boolean,
): AgentMessage[] {
  const [user, assistant] = transcriptRows(route, true)
  const ended: AgentMessage[] = [
    user,
    {
      ...assistant,
      status,
      content: {
        text: status === 'error' ? '' : 'Portrait workflow ready.',
      },
    },
  ]
  if (!newerRunning) return ended
  const threadId = assistant.thread_id
  return [
    ...ended,
    {
      id: 'user-2',
      thread_id: threadId,
      turn_id: NEWER_TURN_ID,
      seq: 3,
      role: 'user',
      status: 'complete',
      content: { text: NEWER_PROMPT },
    },
    {
      id: NEWER_TURN_ID,
      thread_id: threadId,
      turn_id: NEWER_TURN_ID,
      seq: 4,
      role: 'assistant',
      status: 'streaming',
      content: { text: '' },
    },
  ]
}

async function serveEnded(
  page: Page,
  turn: TurnState,
): Promise<{ serve: ((route: Route) => AgentMessage[]) | null }> {
  const state: { serve: ((route: Route) => AgentMessage[]) | null } = {
    serve: null,
  }
  await page.route('**/api/agent/threads/*/messages', (route) => {
    if (route.request().method() !== 'GET' || state.serve === null)
      return route.fallback()
    turn.reads += 1
    return route.fulfill(jsonRoute(state.serve(route)))
  })
  return state
}

export async function reconnectSocket(
  getAgentSocket: () => Promise<WebSocketRoute>,
  nextAgentSocket: () => Promise<WebSocketRoute>,
): Promise<void> {
  const reconnected = nextAgentSocket()
  await (await getAgentSocket()).close()
  await reconnected
}

export async function heldThroughOutage(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  postedMessages: string[],
) {
  await acceptConsentForEveryAccount(page)
  const turn = newTurn()
  const queue = agentPanel.root.getByTestId('agent-prompt-queue')
  await remountIntoOutage(
    comfyPage,
    agentPanel,
    page,
    turn,
    postedMessages,
    queue,
  )
  const ended = await serveEnded(page, turn)
  await expectReadsQuiet(turn, FAILED_READ_ATTEMPTS['503'])
  await expect(queue).toContainText(QUEUED_PROMPT)
  await expect(agentPanel.stopButton).toBeVisible()
  expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
  return { turn, queue, ended }
}
