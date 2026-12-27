import type { AgentMessage } from '@comfyorg/ingest-types'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  PERSONAL_WORKSPACE_NAME,
  TEAM_WORKSPACE_NAME,
} from '@e2e/fixtures/data/workspaceSwitcher'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentWorkspaceSwitcherTest as test } from '@e2e/tests/agent/agentWorkspaceSwitchFixture'
import { expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'
export const RUNNING_PROMPT = 'Build a portrait workflow'
export const QUEUED_PROMPT = 'Then add an upscaler'
const THREAD_ID = 'd4c016c4-3b8c-44cf-97de-1ae27e43e718'
const TURN_ID = '3818ba00-d772-4a3f-98c1-9312725b577d'
export const HELD_RELOAD_MS = 8000

interface Posted {
  content: string
  duringSwitch: boolean
}

export interface Rig {
  page: Page
  agentPanel: AgentPanel
  queue: Locator
  posted: Posted[]
  canceled: string[]
  parked: Route[]
  state: {
    done: boolean
    failing: boolean
    parking: boolean
    failedReads: number
    switching: boolean
  }
}

export const tags = {
  tag: ['@cloud', '@agent'],
  annotation: {
    type: 'issue',
    description: 'https://linear.app/comfyorg/issue/FRONT-5470',
  },
}

export const STALE_STREAMING_TEXT = 'Still composing the portrait'

export function rows(done: boolean, streamingText = ''): AgentMessage[] {
  return [
    {
      id: 'user-1',
      thread_id: THREAD_ID,
      turn_id: TURN_ID,
      seq: 1,
      role: 'user',
      status: 'complete',
      content: { text: RUNNING_PROMPT },
    },
    {
      id: TURN_ID,
      thread_id: THREAD_ID,
      turn_id: TURN_ID,
      seq: 2,
      role: 'assistant',
      status: done ? 'complete' : 'streaming',
      content: { text: done ? 'Portrait workflow ready.' : streamingText },
    },
  ]
}

export function contents(rig: Rig): string[] {
  return rig.posted.map((p) => p.content)
}

export async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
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

export async function mockServer(
  page: Page,
  agentPanel: AgentPanel,
): Promise<Rig> {
  const rig: Rig = {
    page,
    agentPanel,
    queue: agentPanel.root.getByTestId('agent-prompt-queue'),
    posted: [],
    canceled: [],
    parked: [],
    state: {
      done: false,
      failing: false,
      parking: false,
      failedReads: 0,
      switching: false,
    },
  }
  let workspace = 'ws-personal'
  await page.route('**/api/auth/token', async (route) => {
    workspace = route.request().postDataJSON().workspace_id ?? 'ws-personal'
    return route.fallback()
  })
  await page.route('**/api/agent/identity', (route) =>
    route.fulfill(jsonRoute({ user_id: 'uid-1', workspace_id: workspace })),
  )
  await page.route(`**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`, (r) =>
    r.fulfill(
      jsonRoute({
        key: AGENT_CONSENT_SETTING_ID,
        value: true,
        updated_at: '2026-09-09T00:00:00Z',
      }),
    ),
  )
  await page.route('**/api/agent/threads/*/messages', (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      rig.posted.push({
        content: (request.postDataJSON() as { content: string }).content,
        duringSwitch: rig.state.switching,
      })
      return route.fulfill({
        ...jsonRoute({
          thread_id: THREAD_ID,
          message_id:
            rig.posted.length === 1
              ? TURN_ID
              : '3818ba00-d772-4a3f-98c1-9312725b5780',
          workflow_id: 'a81718a4-02ae-41e6-ae85-c33b7bb880f6',
        }),
        status: 202,
      })
    }
    if (!request.url().includes(THREAD_ID)) return route.fulfill(jsonRoute([]))
    if (rig.state.parking) {
      rig.parked.push(route)
      return
    }
    if (rig.state.failing && !rig.state.done) {
      rig.state.failedReads += 1
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'service unavailable' }),
      })
    }
    return route.fulfill(jsonRoute(rows(rig.state.done)))
  })
  await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
    rig.canceled.push(new URL(route.request().url()).pathname)
    return route.fulfill({
      ...jsonRoute({ status: 'cancelling' }),
      status: 202,
    })
  })
  return rig
}

export async function queueBehindRunningTurn(rig: Rig): Promise<void> {
  const { page, agentPanel, queue } = rig

  await test.step('a turn runs in Personal and a follow-up is queued', async () => {
    await agentPanel.open(30000)
    await page.getByRole('button', { name: 'Current user' }).click()
    await expect(page.getByTestId('workspace-switcher-trigger')).toContainText(
      PERSONAL_WORKSPACE_NAME,
    )
    await page.keyboard.press('Escape')
    await agentPanel.sendMessage(RUNNING_PROMPT)
    await expect.poll(() => rig.posted.length).toBe(1)
    await expect(agentPanel.stopButton).toBeVisible()
    await agentPanel.composer.fill(QUEUED_PROMPT)
    await agentPanel.sendButton.click()
    await expect(queue).toContainText(QUEUED_PROMPT)
  })
}

export async function remountPanel(page: Page): Promise<void> {
  await answerSocketHandshakes(page)
  const key = await page.evaluate(
    () =>
      Object.keys(localStorage).find((k) =>
        k.startsWith('firebase:authUser:'),
      ) ?? '',
  )
  expect(key).not.toBe('')
  await inAnotherTab(page, (otherTab) =>
    otherTab.evaluate((k) => localStorage.removeItem(k), key),
  )
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
}

export async function stopWithDelayedHistory(rig: Rig): Promise<void> {
  const { page, agentPanel, queue, state } = rig

  await queueBehindRunningTurn(rig)

  await test.step('the panel remounts and history stays unreadable', async () => {
    state.failing = true
    await remountPanel(page)
    let seen = -1
    let quietSince = Date.now()
    await expect
      .poll(
        () => {
          if (state.failedReads !== seen) {
            seen = state.failedReads
            quietSince = Date.now()
          }
          return seen >= 3 && Date.now() - quietSince > HELD_RELOAD_MS
        },
        { timeout: 90_000, intervals: [250] },
      )
      .toBe(true)
    await nextFrames(page)
    await expect(queue).toContainText(QUEUED_PROMPT)
    await expect(agentPanel.stopButton).toBeVisible()
    expect(contents(rig)).toEqual([RUNNING_PROMPT])
  })

  await test.step('Stop is accepted (202) and its history read is delayed', async () => {
    state.parking = true
    await agentPanel.stopButton.click()
    await expect
      .poll(() => rig.canceled)
      .toEqual([expect.stringContaining(`/messages/${TURN_ID}/cancel`)])
    await expect.poll(() => rig.parked.length).toBeGreaterThanOrEqual(1)
    await nextFrames(page)
    await expect(queue).toContainText(QUEUED_PROMPT)
    expect(contents(rig)).toEqual([RUNNING_PROMPT])
  })
}

export async function answerHistoryComplete(rig: Rig): Promise<number> {
  rig.state.done = true
  rig.state.failing = false
  rig.state.parking = false
  const answered = rig.parked.splice(0)
  await Promise.all(
    answered.map((route) =>
      route.fulfill(jsonRoute(rows(true))).catch(() => {}),
    ),
  )
  return answered.length
}

export interface OldPage {
  queued: boolean
  stopShown: boolean
  staleShown: boolean
}

const OLD_PAGE_PROBE = '/__old-page-probe'

export async function probeOldPage(
  rig: Rig,
): Promise<() => OldPage | undefined> {
  let latest: OldPage | undefined
  await rig.page.route(`**${OLD_PAGE_PROBE}`, (route) => {
    latest = route.request().postDataJSON() as OldPage
    return route.fulfill({ status: 204 })
  })
  await rig.page.evaluate(
    ({ probe, queued, stale, stop }) => {
      const sample = () => {
        const root = document.querySelector('#agent-panel-root')
        const queue = root?.querySelector('[data-testid="agent-prompt-queue"]')
        const state = {
          queued: queue?.textContent.includes(queued) ?? false,
          stopShown: [...(root?.querySelectorAll('button') ?? [])].some(
            (button) =>
              (button.getAttribute('aria-label') ??
                button.textContent.trim()) === stop &&
              button.getClientRects().length > 0,
          ),
          staleShown: root?.textContent.includes(stale) ?? false,
        }
        void fetch(probe, {
          method: 'POST',
          body: JSON.stringify(state),
          keepalive: true,
        }).catch(() => {})
      }
      setInterval(sample, 250)
    },
    {
      probe: OLD_PAGE_PROBE,
      queued: QUEUED_PROMPT,
      stale: STALE_STREAMING_TEXT,
      stop: enMessages.agent.stop,
    },
  )
  return () => latest
}

export const HELD_ON_OLD_PAGE: OldPage = {
  queued: true,
  stopShown: true,
  staleShown: false,
}

export async function switchToTeam(
  rig: Rig,
  whileReloadHeld: () => Promise<void>,
): Promise<void> {
  const { page } = rig
  let heldReloads = 0
  await page.route(
    (url) => url.pathname === '/' || url.pathname === '/index.html',
    async (route) => {
      if (
        heldReloads > 0 ||
        !rig.state.switching ||
        !route.request().isNavigationRequest()
      )
        return route.fallback()
      heldReloads += 1
      await whileReloadHeld()
      return route.fallback()
    },
  )
  const exchanged = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/auth/token') &&
      r.request().method() === 'POST' &&
      r.request().postDataJSON().workspace_id === 'ws-team' &&
      r.ok(),
    { timeout: 60_000 },
  )
  await page.getByRole('button', { name: 'Current user' }).click()
  await page.getByTestId('workspace-switcher-trigger').click()
  rig.state.switching = true
  await page
    .getByTestId('workspace-switcher-panel')
    .getByText(TEAM_WORKSPACE_NAME, { exact: true })
    .click()
  await exchanged
  await page.getByRole('button', { name: 'Current user' }).click()
  await expect(page.getByTestId('workspace-switcher-trigger')).toContainText(
    TEAM_WORKSPACE_NAME,
  )
  await page.keyboard.press('Escape')
  expect(heldReloads).toBe(1)
}

export async function expectNothingReachedTeam(rig: Rig): Promise<void> {
  const { page, agentPanel, queue } = rig
  await agentPanel.open(30000)
  await nextFrames(page)
  await expect(agentPanel.root.getByText(QUEUED_PROMPT)).toHaveCount(0)
  await expect(queue).toHaveCount(0)
  expect(rig.posted.filter((p) => p.content === QUEUED_PROMPT)).toEqual([])
  expect(contents(rig)).toEqual([RUNNING_PROMPT])
}
