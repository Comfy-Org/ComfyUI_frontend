import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type { WorkflowSidebarFileResponse } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type { CloudWorkflowEntry } from '@/workbench/extensions/agent/schemas/agentApiSchema'

type WorkflowSelection = {
  expectCopyKeepsChat: (copy: {
    name: string
    copyId: string
    prompt: string
    followUp: string
  }) => Promise<void>
  savedPaths: string[]
  savedWorkflowId: (name: string) => string | undefined
  addListedWorkflow: (workflow: CloudWorkflowEntry) => void
  postedMessages: string[]
  finishSave: (success: boolean) => void
  pauseMessagePosts: () => void
  resumeMessagePosts: () => void
  pauseWorkflowLookups: () => void
  resumeWorkflowLookups: () => void
  workflowLookups: () => number
  listingsServed: () => number
  stopListingShort: () => void
  completeListing: () => void
  renameListedWorkflow: (from: string, to: string) => void
  holdNameLookups: () => void
  answerNameLookups: (entries: CloudWorkflowEntry[]) => void
  nameLookups: () => string[]
  openTemporaryTab: (filename: string) => Promise<void>
  suppressActivationNudge: () => Promise<void>
}

function moveSavedWorkflow(
  source: string,
  destination: string,
  savedContent: Map<string, string>,
  savedFiles: UserDataFullInfo[],
  workflows: CloudWorkflowEntry[],
): UserDataFullInfo | undefined {
  const content = savedContent.get(source)
  const file = savedFiles.find((item) => item.path === source)
  const workflow = workflows.find(
    (item) => item.name === source.slice('workflows/'.length, -'.json'.length),
  )
  if (content === undefined || !file || !workflow) return

  savedContent.delete(source)
  savedContent.set(destination, content)
  file.path = destination
  file.modified = Date.now()
  workflow.name = destination.slice('workflows/'.length, -'.json'.length)
  return file
}

export const workflowSelectionTest = base.extend<{
  nodeDefinitions: Record<string, ComfyNodeDef> | undefined
  workflowSelectionFeatures: Partial<RemoteConfig> | undefined
  workflowSelectionSettings: Record<string, unknown> | undefined
  workflowSelection: WorkflowSelection
}>({
  nodeDefinitions: [undefined, { option: true }],
  workflowSelectionFeatures: [undefined, { option: true }],
  workflowSelectionSettings: [undefined, { option: true }],
  workflowSelection: async (
    {
      page,
      nodeDefinitions,
      workflowSelectionFeatures,
      workflowSelectionSettings,
    },
    use,
  ) => {
    if (nodeDefinitions)
      await page.route('**/api/object_info', (route) =>
        route.fulfill(jsonRoute(nodeDefinitions)),
      )
    // Tab restore keys open tabs by the socket's client id, so a spec that
    // turns it on needs a socket that reports one.
    if (workflowSelectionSettings?.['Comfy.Workflow.Persist'] === true)
      await page.routeWebSocket(/\/ws(?:\?|$)/, (socket) => {
        socket.send(
          JSON.stringify({
            type: 'status',
            data: {
              sid: 'workflow-selection',
              status: { exec_info: { queue_remaining: 0 } },
            },
          }),
        )
      })
    await bootAgentApp(page, true, {
      features: workflowSelectionFeatures,
      settings: workflowSelectionSettings,
      objectInfo: nodeDefinitions ? 'server' : undefined,
    })
    const workflows: CloudWorkflowEntry[] = []
    const savedFiles: UserDataFullInfo[] = []
    const savedContent = new Map<string, string>()
    const savedPaths: string[] = []
    const postedMessages: string[] = []
    let finishSave = (_success: boolean) => {}
    let pendingLookup: Promise<void> | undefined
    let resumeWorkflowLookups = () => {}
    let pendingPost: Promise<void> | undefined
    let resumeMessagePosts = () => {}
    let lookupCount = 0
    let listingsServedCount = 0
    let listingStopsShort = false
    let answerHeldNameLookups:
      | ((entries: CloudWorkflowEntry[]) => void)
      | undefined
    let heldNameLookups: Promise<CloudWorkflowEntry[]> | undefined
    const nameLookups: string[] = []
    function forgetSavedWorkflow(path: string): void {
      const name = path.slice('workflows/'.length, -'.json'.length)
      savedContent.delete(path)
      const fileIndex = savedFiles.findIndex((file) => file.path === path)
      if (fileIndex !== -1) savedFiles.splice(fileIndex, 1)
      const workflowIndex = workflows.findIndex(
        (workflow) => workflow.name === name,
      )
      if (workflowIndex !== -1) workflows.splice(workflowIndex, 1)
    }
    await page.route('**/api/workflows?*', async (route) => {
      lookupCount++
      const url = new URL(route.request().url())
      const name = url.searchParams.get('name')
      if (name !== null) {
        nameLookups.push(name)
        const entries =
          (await heldNameLookups) ??
          workflows.filter((entry) => entry.name?.includes(name))
        return route.fulfill(
          jsonRoute({
            data: entries,
            pagination: {
              offset: 0,
              limit: 100,
              total: entries.length,
              has_more: false,
            },
          }),
        )
      }
      await pendingLookup
      if (listingStopsShort) {
        if (url.searchParams.has('offset'))
          return route.fulfill({ status: 503, json: { error: 'unavailable' } })
        await route.fulfill(
          jsonRoute({
            data: workflows,
            pagination: {
              offset: 0,
              limit: 100,
              total: workflows.length + 1,
              has_more: true,
            },
          }),
        )
        listingsServedCount++
        return
      }
      await route.fulfill(
        jsonRoute({
          data: workflows,
          pagination: {
            offset: 0,
            limit: 100,
            total: workflows.length,
            has_more: false,
          },
        }),
      )
      listingsServedCount++
    })
    await page.route('**/api/workflows/*/sidebar-file', (route) => {
      const workflowId = decodeURIComponent(
        new URL(route.request().url()).pathname
          .split('/workflows/')[1]
          .split('/')[0],
      )
      const workflow = workflows.find(({ id }) => id === workflowId)
      if (!workflow) return route.fulfill({ status: 404 })
      const path = `workflows/${workflow.name}.json`
      const file = savedFiles.find((candidate) => candidate.path === path)
      if (!file) return route.fulfill({ status: 409 })
      const sidebarFile: WorkflowSidebarFileResponse = {
        path,
        modified: file.modified,
        size: file.size,
      }
      return route.fulfill(jsonRoute(sidebarFile))
    })
    await page.route('**/api/agent/threads**', async (route) => {
      if (route.request().method() === 'POST') {
        postedMessages.push(route.request().postData() ?? '')
        await pendingPost
      }
      return route.fulfill(jsonRoute(emptyAgentThreadList()))
    })
    await page.route('**/api/userdata?*', (route) => {
      const dir = new URL(route.request().url()).searchParams.get('dir')
      if (dir !== 'workflows') return route.fallback()
      return route.fulfill(
        jsonRoute(
          savedFiles.map((file) => ({
            ...file,
            path: file.path.slice('workflows/'.length),
          })),
        ),
      )
    })
    await page.route('**/api/userdata/*', async (route) => {
      const path = decodeURIComponent(
        new URL(route.request().url()).pathname.split('/userdata/')[1],
      )
      if (!path.startsWith('workflows/')) return route.fallback()
      if (route.request().method() === 'GET') {
        const content = savedContent.get(path)
        return content === undefined
          ? route.fulfill({ status: 404 })
          : route.fulfill({ contentType: 'application/json', body: content })
      }
      if (route.request().method() !== 'POST') return route.fallback()
      savedPaths.push(path)
      const success = await new Promise<boolean>((resolve) => {
        finishSave = resolve
      })
      if (!success)
        return route.fulfill({ status: 500, body: 'Save unavailable' })
      workflows.push({
        id: `a81718a4-02ae-41e6-ae85-${String(workflows.length + 1).padStart(12, '0')}`,
        name: path.slice('workflows/'.length, -'.json'.length),
      })
      const file: UserDataFullInfo = {
        path,
        modified: Date.now(),
        size: route.request().postDataBuffer()?.length ?? 1,
      }
      savedFiles.push(file)
      savedContent.set(path, route.request().postData() ?? '{}')
      return route.fulfill(jsonRoute(file))
    })
    await page.route('**/api/userdata/*/move/*', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const path = decodeURIComponent(
        new URL(route.request().url()).pathname.split('/userdata/')[1],
      )
      const moveSeparator = '/move/'
      const moveIndex = path.indexOf(moveSeparator)
      const movedFile = moveSavedWorkflow(
        path.slice(0, moveIndex),
        path.slice(moveIndex + moveSeparator.length),
        savedContent,
        savedFiles,
        workflows,
      )
      return movedFile
        ? route.fulfill(jsonRoute(movedFile))
        : route.fulfill({ status: 404 })
    })
    await page.route('**/api/userdata/*', (route) => {
      const path = decodeURIComponent(
        new URL(route.request().url()).pathname.split('/userdata/')[1],
      )
      if (
        route.request().method() !== 'DELETE' ||
        !path.startsWith('workflows/')
      )
        return route.fallback()
      forgetSavedWorkflow(path)
      return route.fulfill({ status: 204 })
    })
    await use({
      expectCopyKeepsChat: async ({ name, copyId, prompt, followUp }) => {
        const panel = new AgentPanel(page)
        const topbar = new Topbar(page)
        await topbar.getWorkflowTab(name).click()
        await expect(topbar.getActiveTab()).toHaveText(name)
        await panel.expectUserMessages([prompt])
        await panel.close()
        await panel.open()
        await panel.expectUserMessages([prompt])
        const posted = page.waitForRequest(
          (request) =>
            request.method() === 'POST' &&
            /\/api\/agent\/threads\/[^/]+\/messages$/.test(
              new URL(request.url()).pathname,
            ),
        )
        await panel.sendMessage(followUp)
        const body = zAgentPostMessageRequest.parse(
          (await posted).postDataJSON(),
        )
        expect(body.content).toBe(followUp)
        expect(body.workflow_id).toBe(copyId)
      },
      savedPaths,
      savedWorkflowId: (name) =>
        workflows.find((entry) => entry.name === name)?.id,
      addListedWorkflow: (workflow) => {
        workflows.push(workflow)
      },
      postedMessages,
      finishSave: (success) => finishSave(success),
      pauseMessagePosts: () => {
        pendingPost = new Promise<void>((resolve) => {
          resumeMessagePosts = resolve
        })
      },
      resumeMessagePosts: () => resumeMessagePosts(),
      pauseWorkflowLookups: () => {
        pendingLookup = new Promise<void>((resolve) => {
          resumeWorkflowLookups = resolve
        })
      },
      resumeWorkflowLookups: () => resumeWorkflowLookups(),
      workflowLookups: () => lookupCount,
      listingsServed: () => listingsServedCount,
      stopListingShort: () => {
        listingStopsShort = true
      },
      renameListedWorkflow: (from, to) => {
        const workflow = workflows.find((entry) => entry.name === from)
        if (workflow) workflow.name = to
      },
      completeListing: () => {
        listingStopsShort = false
      },
      holdNameLookups: () => {
        heldNameLookups = new Promise((resolve) => {
          answerHeldNameLookups = resolve
        })
      },
      answerNameLookups: (entries) => answerHeldNameLookups?.(entries),
      nameLookups: () => nameLookups,
      openTemporaryTab: async (filename: string) => {
        await page.evaluate(async (name) => {
          const store = (window.app!.extensionManager as WorkspaceStore)
            .workflow
          const blank = store.createTemporary(name)
          await store.openWorkflow(blank)
        }, filename)
      },
      suppressActivationNudge: async () => {
        await page.evaluate(() =>
          localStorage.setItem('Comfy.AgentPanel.activationVisits', '2'),
        )
      },
    })
    finishSave(false)
    resumeWorkflowLookups()
    resumeMessagePosts()
  },
})
