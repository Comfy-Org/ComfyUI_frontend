import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest as test } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { TestIds } from '@e2e/fixtures/selectors'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const ORIGINAL = 'Landscape Study'
const COPY = 'Portrait Study'
const PROMPT = 'Help me refine this workflow'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645059
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645063
const listing = /\/api\/workflows\?/
let partialWalks = 0
let listedName = ORIGINAL

test.beforeEach(async ({ page, workflowSelection }) => {
  const panel = new AgentPanel(page)
  const topbar = new Topbar(page)
  let socket: WebSocketRoute | undefined
  let transcript: AgentMessage[] = []
  await page.routeWebSocket(AGENT_SOCKET_URL, (connection) => {
    socket = connection
  })
  await panel.open()
  async function saveAs(name: string) {
    const saving = topbar.saveWorkflowAs(name)
    await expect
      .poll(() => workflowSelection.savedPaths)
      .toContain(`workflows/${name}.json`)
    workflowSelection.finishSave(true)
    await saving
    await expect(topbar.getActiveTab()).toHaveText(name)
  }
  await saveAs(ORIGINAL)
  const originalId = workflowSelection.savedWorkflowId(ORIGINAL)
  assert(originalId)
  const turn = {
    thread_id: 'b2f1c7a4-8d3e-4f60-9a51-3c7e2d9b8f14',
    message_id: '5a9d2e81-7c4b-4e3f-8b16-2d0f9c7a6e53',
    workflow_id: originalId,
  } satisfies AgentTurnAccepted
  await page.route('**/api/experiment/models', (route) =>
    route.fulfill(jsonRoute([])),
  )
  const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
  await page.route('**/api/agent/run-mode', (route) =>
    route.fulfill(jsonRoute(runMode)),
  )
  const thread = agentThreadSummary(turn.thread_id, PROMPT, {
    workflow_id: turn.workflow_id,
  })
  await page.route('**/api/agent/threads{,?*}', (route) => {
    const workflowId = new URL(route.request().url()).searchParams.get(
      'workflow_id',
    )
    const hasChat =
      transcript.length > 0 && (!workflowId || workflowId === turn.workflow_id)
    return route.fulfill(jsonRoute(agentThreadPage(hasChat ? [thread] : [])))
  })
  await page.route('**/api/agent/threads/*/messages', (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill(jsonRoute(transcript))
    const { client_message_id } = zAgentPostMessageRequest.parse(
      request.postDataJSON(),
    )
    transcript = agentUserTranscript(
      turn.thread_id,
      turn.workflow_id,
      PROMPT,
    ).map((message) => ({
      ...message,
      content: { text: PROMPT, client_message_id },
    }))
    return route.fulfill({ ...jsonRoute(turn), status: 202 })
  })

  await panel.sendMessage(PROMPT)
  await expect(panel.stopButton).toBeVisible()
  assert(socket, 'Agent WebSocket was not connected')
  socket.send(
    JSON.stringify({
      type: 'agent_message_done',
      data: { message_id: turn.message_id, thread_id: turn.thread_id },
    }),
  )
  await expect(panel.stopButton).toHaveCount(0)
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])

  // From here on the library walk names the original on its first page and
  // then loses the connection. A confirmed name survives one such walk, so
  // after two the original is listed but unconfirmed, and the copy never
  // appears.
  partialWalks = 0
  listedName = ORIGINAL
  await page.route(listing, (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.has('name')) return route.fallback()
    if (url.searchParams.has('offset')) {
      partialWalks++
      return route.abort('connectionfailed')
    }
    return route.fulfill(
      jsonRoute({
        data: [{ id: originalId, name: listedName }],
        pagination: { offset: 0, limit: 100, total: 2, has_more: true },
      }),
    )
  })
  await saveAs(COPY)
  await expect(topbar.tabs).toHaveCount(2)
})

function picker(page: Page, original = ORIGINAL) {
  const panel = new AgentPanel(page)
  const topbar = new Topbar(page)
  const workflowsMenu = panel.root.getByRole('menuitem', {
    name: enMessages.agent.workflows,
    exact: true,
  })
  async function referenceOriginal() {
    const walksBefore = partialWalks
    await panel.composer.fill('@')
    await workflowsMenu.click()
    await expect.poll(() => partialWalks).toBeGreaterThan(walksBefore)
    await panel.composer.fill('')
    await panel.composer.fill('@')
    await workflowsMenu.click()
    await expect.poll(() => partialWalks).toBeGreaterThan(walksBefore + 1)
    const row = panel.root.getByRole('menuitem', {
      name: original,
      exact: true,
    })
    await expect(row).toBeVisible()
    await row.click()
  }
  const chip = panel.root
    .getByTestId('workflow-reference-chip')
    .getByRole('button', { name: `Open ${original}`, exact: true })
  return { panel, topbar, referenceOriginal, chip }
}

test(
  'opens the still-open original from the copy while a partial listing names it',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { topbar, referenceOriginal, chip } = picker(page)
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await referenceOriginal()
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
    await expect(topbar.tabs).toHaveCount(2)
  },
)

test(
  'opens the original from the copy after a reload',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { panel, topbar, referenceOriginal, chip } = picker(page)
    await panel.reload()
    // Tab restore does not bring the original back here, so reopen it.
    const sidebar = new WorkflowsSidebarTab(page)
    await sidebar.open()
    await sidebar.openSavedWorkflow(ORIGINAL)
    await sidebar.close()
    await expect(topbar.getWorkflowTab(ORIGINAL)).toBeVisible()
    await topbar.getWorkflowTab(COPY).click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await referenceOriginal()
    const tabCount = await topbar.tabs.count()
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
    await expect(topbar.tabs).toHaveCount(tabCount)
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062218116
// Tab restore brings the original back as an unloaded background tab, which
// proves only its path until its document is read.
test.describe('with tab restore', () => {
  test.use({ workflowSelectionSettings: { 'Comfy.Workflow.Persist': true } })
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063059783
  // Setup plus a reload leaves little of the default budget on a loaded runner.
  test.describe.configure({ timeout: 30_000 })

  async function reloadToCopy(page: Page) {
    const { panel, topbar } = picker(page)
    await panel.reload()
    await expect(topbar.getWorkflowTab(ORIGINAL)).toBeVisible()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
  }

  test(
    'opens the restored original from the copy after a reload',
    { tag: ['@cloud', '@agent'] },
    async ({ page }) => {
      const { topbar, referenceOriginal, chip } = picker(page)
      await reloadToCopy(page)
      await referenceOriginal()
      const tabCount = await topbar.tabs.count()
      await chip.click()
      await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
      await expect(topbar.tabs).toHaveCount(tabCount)
    },
  )

  test(
    'does not open a replacement saved at the original path while the app was closed',
    { tag: ['@cloud', '@agent'] },
    async ({ page }) => {
      const { topbar, referenceOriginal, chip } = picker(page)
      const originalPath = `workflows/${ORIGINAL}.json`
      const saved = await page.evaluate(async (path) => {
        const response = await fetch(
          `/api/userdata/${encodeURIComponent(path)}`,
        )
        return response.text()
      }, originalPath)
      const replacement = JSON.stringify({
        ...JSON.parse(saved),
        id: '0d7c3b9e-6f21-4a85-b4e0-9c2a1f8d5e37',
      })
      await page.route(
        (url) => decodeURIComponent(url.pathname).endsWith(`/${originalPath}`),
        (route) =>
          route.request().method() === 'GET'
            ? route.fulfill({
                contentType: 'application/json',
                body: replacement,
              })
            : route.fallback(),
      )
      await reloadToCopy(page)
      await referenceOriginal()
      await chip.click()
      await expect(
        page
          .getByTestId('toast')
          .getByText(enMessages.agent.targetNavigationUnavailable),
      ).toBeVisible()
      await expect(topbar.getActiveTab()).toHaveText(COPY)
    },
  )

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063003196
  test(
    'opens the restored original from the copy after it was renamed while its document was read',
    { tag: ['@cloud', '@agent'] },
    async ({ page }) => {
      const RENAMED = `${ORIGINAL} v2`
      const originalPath = `workflows/${ORIGINAL}.json`
      const { topbar, referenceOriginal, chip } = picker(page, RENAMED)
      let heldRead: (() => Promise<void>) | undefined
      await page.route(
        (url) => decodeURIComponent(url.pathname).endsWith(`/${originalPath}`),
        (route) => {
          if (route.request().method() !== 'GET' || heldRead !== undefined)
            return route.fallback()
          return new Promise<void>((release) => {
            heldRead = async () => {
              await route.fallback()
              release()
            }
          })
        },
      )
      await reloadToCopy(page)
      await expect.poll(() => heldRead !== undefined).toBe(true)

      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      await sidebar.renameWorkflow(sidebar.getPersistedItem(ORIGINAL), RENAMED)
      await sidebar.close()
      listedName = RENAMED
      await expect(topbar.getWorkflowTab(RENAMED)).toBeVisible()
      await heldRead!()

      await expect(topbar.getActiveTab()).toHaveText(COPY)
      await referenceOriginal()
      const tabCount = await topbar.tabs.count()
      await chip.click()
      await expect(topbar.getActiveTab()).toHaveText(RENAMED)
      await expect(topbar.tabs).toHaveCount(tabCount)
    },
  )

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062697906
  // Reading the restored original's document must not count as opening it,
  // or its first real open skips the missing resource scans.
  test.describe('with the Issues tab', () => {
    test.use({
      workflowSelectionSettings: {
        'Comfy.Workflow.Persist': true,
        'Comfy.RightSidePanel.ShowErrorsTab': true,
      },
    })

    /**
     * Serves the original with a missing resource and the real node
     * definitions. With `failFirstRead`, the first read of the original's
     * file loses the connection.
     */
    async function serveOriginalWith(
      page: Page,
      asset: string,
      { failFirstRead = false } = {},
    ) {
      const originalPath = `workflows/${ORIGINAL}.json`
      const saved = await page.evaluate(async (path) => {
        const response = await fetch(
          `/api/userdata/${encodeURIComponent(path)}`,
        )
        return response.text()
      }, originalPath)
      const withMissing = JSON.stringify({
        ...JSON.parse(
          readFileSync(`browser_tests/assets/missing/${asset}.json`, 'utf8'),
        ),
        id: JSON.parse(saved).id,
      })
      let failed = !failFirstRead
      await page.route(
        (url) => decodeURIComponent(url.pathname).endsWith(`/${originalPath}`),
        (route) => {
          if (route.request().method() !== 'GET') return route.fallback()
          if (!failed) {
            failed = true
            return route.abort('connectionfailed')
          }
          return route.fulfill({
            contentType: 'application/json',
            body: withMissing,
          })
        },
      )
      // The boot mock knows no nodes. The real ones let a missing model or
      // file be reported as such rather than as a missing node.
      const nodeDefinitions = await (
        await page.request.get(new URL('/api/object_info', page.url()).href)
      ).json()
      await page.route('**/api/object_info', (route) =>
        route.fulfill(jsonRoute(nodeDefinitions)),
      )
    }

    async function expectWarning(page: Page, group: string) {
      const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      await expect(overlay).toBeVisible()
      await overlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
      await expect(
        page.getByTestId(TestIds.propertiesPanel.errorsTab),
      ).toBeVisible()
      await expect(page.getByTestId(group)).toBeVisible()
    }

    for (const { missing, asset, group } of [
      {
        missing: 'node',
        asset: 'missing_nodes',
        group: TestIds.dialogs.missingNodePacksGroup,
      },
      {
        missing: 'model',
        asset: 'missing_models',
        group: TestIds.dialogs.missingModelsGroup,
      },
      {
        missing: 'media',
        asset: 'missing_media_single',
        group: TestIds.dialogs.missingMediaGroup,
      },
    ]) {
      test(
        `warns about a missing ${missing} when the restored original is first opened`,
        { tag: ['@cloud', '@agent'] },
        async ({ page }) => {
          const topbar = new Topbar(page)
          await serveOriginalWith(page, asset)
          await reloadToCopy(page)

          await topbar.getWorkflowTab(ORIGINAL).click()
          await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
          await expectWarning(page, group)
        },
      )
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063003193
    test(
      'opens the restored original from the copy and warns on first open after its first read failed',
      { tag: ['@cloud', '@agent'] },
      async ({ page }) => {
        const { topbar, referenceOriginal, chip } = picker(page)
        await serveOriginalWith(page, 'missing_nodes', { failFirstRead: true })
        await reloadToCopy(page)

        await referenceOriginal()
        const tabCount = await topbar.tabs.count()
        await chip.click()
        await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
        await expect(topbar.tabs).toHaveCount(tabCount)
        await expectWarning(page, TestIds.dialogs.missingNodePacksGroup)
      },
    )
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062218122
test(
  'keeps a rename another tab made to the original when this tab opens a workflow',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const RENAMED = `${ORIGINAL} v2`
    const from = `workflows/${ORIGINAL}.json`
    const to = `workflows/${RENAMED}.json`
    const { panel, topbar, referenceOriginal, chip } = picker(page, RENAMED)
    // The other tab renames the original: the file moves, and that tab
    // persists the original's new path into the shared bindings.
    const moved = await page.evaluate(
      async ([source, dest]) =>
        (
          await fetch(
            `/api/userdata/${encodeURIComponent(source)}/move/${encodeURIComponent(dest)}?overwrite=false`,
            { method: 'POST' },
          )
        ).ok,
      [from, to],
    )
    expect(moved).toBe(true)
    listedName = RENAMED
    const synced = page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          window.addEventListener('storage', (event) => {
            if (event.key?.startsWith('Comfy.Agent.WorkflowTabBindings:'))
              resolve()
          }),
        ),
    )
    await inAnotherTab(page, (otherTab) =>
      otherTab.evaluate(
        ([source, dest]) => {
          const key = Object.keys(localStorage).find((name) =>
            name.startsWith('Comfy.Agent.WorkflowTabBindings:'),
          )
          if (key === undefined) throw new Error('No Agent bindings stored')
          const bindings: Record<
            string,
            { saveAsSource?: { tabPath: string } }
          > = JSON.parse(localStorage.getItem(key) ?? '{}')
          let renamed = 0
          for (const record of Object.values(bindings)) {
            if (record.saveAsSource?.tabPath !== source) continue
            record.saveAsSource.tabPath = dest
            renamed++
          }
          if (renamed !== 1) throw new Error(`Renamed ${renamed} sources`)
          localStorage.setItem(key, JSON.stringify(bindings))
        },
        [from, to],
      ),
    )
    await synced
    // This tab has adopted the rename and still shows the original under its
    // old name. Opening any workflow must not write that old path back.
    await topbar.newWorkflowButton.click()
    await expect(topbar.tabs).toHaveCount(3)
    await topbar.getWorkflowTab(COPY).click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await panel.reload()
    const sidebar = new WorkflowsSidebarTab(page)
    await sidebar.open()
    await sidebar.openSavedWorkflow(RENAMED)
    await sidebar.close()
    await expect(topbar.getWorkflowTab(RENAMED)).toBeVisible()
    await topbar.getWorkflowTab(COPY).click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await referenceOriginal()
    const tabCount = await topbar.tabs.count()
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(RENAMED)
    await expect(topbar.tabs).toHaveCount(tabCount)
  },
)
