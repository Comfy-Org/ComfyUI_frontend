import { readFileSync } from 'fs'
import { readFile } from 'node:fs/promises'

import { expect } from '@playwright/test'
import { z } from 'zod'
import { networkIsolationFixture as test } from '@e2e/fixtures/networkIsolationFixture'

import type { AppMode } from '@comfyorg/graph-model/appMode'
import type { ChangeTracker } from '@/scripts/changeTracker'
import type {
  ComfyApiWorkflow,
  ComfyNode,
  ComfyWorkflowJSON
} from '@comfyorg/graph-model/workflowSchema'
import {
  zComfyWorkflow,
  zComfyWorkflow1,
  zNodeId
} from '@comfyorg/graph-model/workflowSchema'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { APIRequestContext, Locator } from '@playwright/test'
import type { ComfyMenu } from '@e2e/fixtures/components/ComfyMenu'
import type { CommandHelper } from '@e2e/fixtures/helpers/CommandHelper'
import type { ConfirmDialog } from '@e2e/fixtures/components/ConfirmDialog'
import type { ContextMenu } from '@e2e/fixtures/components/ContextMenu'
import type { ToastHelper } from '@e2e/fixtures/helpers/ToastHelper'
import { UserDataHelper } from '@e2e/fixtures/helpers/UserDataHelper'
import type { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { assetPath } from '@e2e/fixtures/utils/paths'

type ComfyPageHost = ComfyPageCore & {
  readonly vueNodes: VueNodeHelpers
  readonly menu: ComfyMenu
  readonly workflowUploadInput: Locator
  readonly url: string
  readonly apiUrl: string
  readonly toast: ToastHelper
  readonly request: APIRequestContext
  readonly id: string
  readonly contextMenu: ContextMenu
  readonly confirmDialog: ConfirmDialog
  readonly command: CommandHelper
  waitForAppReady(): Promise<void>
}

type FolderStructure = {
  [key: string]: FolderStructure | string
}

export type WorkflowOverrides = {
  nodes?: Record<string, Partial<ComfyNode>>
  workflow?: Record<string, unknown>
  fileName?: string
}

const zWorkflowNodes = z
  .object({ nodes: z.array(z.object({ id: zNodeId }).passthrough()) })
  .passthrough()

function workflowWithOverrides(
  workflowName: string,
  { nodes = {}, workflow = {}, fileName }: WorkflowOverrides
) {
  const asset = zWorkflowNodes.parse(
    JSON.parse(readFileSync(assetPath(`${workflowName}.json`), 'utf-8'))
  )
  const unknownIds = Object.keys(nodes).filter(
    (id) => !asset.nodes.some((node) => String(node.id) === id)
  )
  if (unknownIds.length > 0)
    throw new Error(`${workflowName} has no node ${unknownIds.join(', ')}`)
  return {
    name: `${fileName ?? workflowName.split('/').at(-1)}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        ...asset,
        ...workflow,
        nodes: asset.nodes.map((node) => ({
          ...node,
          ...nodes[String(node.id)]
        }))
      })
    )
  }
}

export class WorkflowHelper {
  constructor(private readonly comfyPage: ComfyPageHost) {}

  convertLeafToContent(structure: FolderStructure): FolderStructure {
    const result: FolderStructure = {}

    for (const [key, value] of Object.entries(structure)) {
      if (typeof value === 'string') {
        const filePath = assetPath(value)
        result[key] = readFileSync(filePath, 'utf-8')
      } else {
        result[key] = this.convertLeafToContent(value)
      }
    }

    return result
  }

  async readDownload(trigger: () => Promise<void>): Promise<unknown> {
    const downloadPromise = this.comfyPage.page.waitForEvent('download')
    await trigger()
    const downloadPath = await (await downloadPromise).path()
    return JSON.parse(await readFile(downloadPath, 'utf8'))
  }

  async setupWorkflowsDirectory(structure: FolderStructure) {
    const resp = await this.comfyPage.request.post(
      `${this.comfyPage.url}/api/devtools/setup_folder_structure`,
      {
        data: {
          tree_structure: this.convertLeafToContent(structure),
          base_path: `user/${this.comfyPage.id}/workflows`
        }
      }
    )

    if (resp.status() !== 200) {
      throw new Error(
        `Failed to setup workflows directory: ${await resp.text()}`
      )
    }

    await this.comfyPage.page.evaluate(async () => {
      await (
        window.app!.extensionManager as WorkspaceStore
      ).workflow.syncWorkflows()
    })

    // Wait for Vue to re-render the workflow list
    await this.comfyPage.nextFrame()
  }

  async waitForDraftPersisted() {
    await this.comfyPage.page.waitForFunction(() =>
      Object.keys(localStorage).some((key) =>
        key.startsWith('Comfy.Workflow.Draft.v2:')
      )
    )
  }

  async getDraftWorkflows(): Promise<ComfyWorkflowJSON[]> {
    const workflows = await this.comfyPage.page.evaluate(() => {
      const workflows: unknown[] = []
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith('Comfy.Workflow.Draft.v2:')) continue
        const rawPayload = localStorage.getItem(key)
        if (rawPayload === null) continue

        const payload: unknown = JSON.parse(rawPayload)
        if (
          typeof payload !== 'object' ||
          payload === null ||
          !('data' in payload) ||
          typeof payload.data !== 'string'
        ) {
          throw new Error('Draft payload has no workflow JSON')
        }
        const workflow: unknown = JSON.parse(payload.data)
        workflows.push(workflow)
      }
      return workflows
    })
    return workflows.map((workflow) =>
      zComfyWorkflow.or(zComfyWorkflow1).parse(workflow)
    )
  }

  /** Waits for V2 draft index recency, not payload content freshness. */
  async waitForDraftIndexUpdatedSince(updatedSince: number) {
    await this.comfyPage.page.waitForFunction((indexUpdatedSince) => {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i)
        if (!key?.startsWith('Comfy.Workflow.DraftIndex.v2:')) continue

        const json = window.localStorage.getItem(key)
        if (!json) continue

        try {
          const index = JSON.parse(json)
          if (
            typeof index.updatedAt === 'number' &&
            index.updatedAt >= indexUpdatedSince
          ) {
            return true
          }
        } catch {
          // Ignore malformed storage while waiting for persistence.
        }
      }

      return false
    }, updatedSince)
  }

  /** Drops every persisted workflow draft and its index entry. */
  async clearPersistedDrafts() {
    await this.comfyPage.page.evaluate(() => {
      const draftKeys = Object.keys(localStorage).filter(
        (key) =>
          key.startsWith('Comfy.Workflow.Draft.v2:') ||
          key.startsWith('Comfy.Workflow.DraftIndex.v2:')
      )
      for (const key of draftKeys) localStorage.removeItem(key)
    })
  }

  /**
   * Reloads the current page and waits for the app to initialize.
   * Unlike ComfyPage.setup(), this preserves localStorage (drafts) and
   * the URL hash (subgraph navigation state), so the app restores
   * exactly where the user left off.
   */
  async reloadAndWaitForApp() {
    await this.comfyPage.page.reload({ waitUntil: 'domcontentloaded' })
    await this.comfyPage.waitForAppReady()
    if (test.info().tags.includes('@vue-nodes')) {
      await this.comfyPage.vueNodes.waitForNodes()
    }
  }

  async loadGraphData(workflow: ComfyWorkflowJSON): Promise<void> {
    await this.comfyPage.page.evaluate(async (wf) => {
      await window.app!.loadGraphData(wf)
    }, workflow)
    await this.comfyPage.nextFrame()
    if (test.info().tags.includes('@vue-nodes')) {
      await this.comfyPage.vueNodes.waitForNodes()
    }
  }

  async loadWorkflowData(workflowName: string) {
    const workflow = zComfyWorkflow.parse(
      JSON.parse(readFileSync(assetPath(`${workflowName}.json`), 'utf-8'))
    )
    await this.loadGraphData(workflow)
  }

  /**
   * Opens an asset as an uploaded workflow file. `overrides` replaces fields
   * of the nodes with those IDs, top-level workflow fields, and the file name.
   */
  async loadWorkflow(workflowName: string, overrides: WorkflowOverrides = {}) {
    await this.comfyPage.workflowUploadInput.setInputFiles(
      Object.keys(overrides).length > 0
        ? workflowWithOverrides(workflowName, overrides)
        : assetPath(`${workflowName}.json`)
    )
    await expect(this.comfyPage.workflowUploadInput).toHaveValue('')
    await this.comfyPage.nextFrame()
    if (test.info().tags.includes('@vue-nodes')) {
      await this.comfyPage.vueNodes.waitForNodes()
    }
  }

  async getPersistedWorkflow(workflowName: string): Promise<ComfyWorkflowJSON> {
    const workflowPath = `/api/userdata/${encodeURIComponent(`workflows/${workflowName}.json`)}`
    const response = await this.comfyPage.request.get(
      `${this.comfyPage.apiUrl}${workflowPath}`,
      { headers: { 'Comfy-User': this.comfyPage.id } }
    )
    expect(response.ok()).toBe(true)
    return zComfyWorkflow.parse(await response.json())
  }

  async saveWorkflow(workflowName: string): Promise<ComfyWorkflowJSON> {
    return this.captureWorkflowSave(workflowName, () =>
      this.comfyPage.menu.topbar.saveWorkflow(workflowName)
    )
  }

  async saveActiveWorkflow(workflowName: string): Promise<ComfyWorkflowJSON> {
    return this.captureWorkflowSave(workflowName, () =>
      this.comfyPage.menu.topbar.triggerTopbarCommand(['File', 'Save'])
    )
  }

  private async captureWorkflowSave(
    workflowName: string,
    save: () => Promise<void>
  ): Promise<ComfyWorkflowJSON> {
    const workflowPath = `/api/userdata/${encodeURIComponent(`workflows/${workflowName}.json`)}`
    const saveResponse = this.comfyPage.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === workflowPath &&
        response.request().method() === 'POST'
    )
    await save()
    const response = await saveResponse
    expect(response.status()).toBe(200)
    expect(response.request().headers()['comfy-user']).toBe(this.comfyPage.id)
    return zComfyWorkflow.parse(response.request().postDataJSON())
  }

  async reloadAndOpenPersistedWorkflow(workflowName: string): Promise<void> {
    await this.reloadAndWaitForApp()
    const { topbar, workflowsTab } = this.comfyPage.menu
    if (await topbar.getWorkflowTab(workflowName).isVisible()) {
      await topbar.closeWorkflowTab(workflowName)
      await expect(topbar.getWorkflowTab(workflowName)).toHaveCount(0)
    }
    await workflowsTab.open()
    await workflowsTab.getPersistedItem(workflowName).click()
    await this.waitForWorkflowIdle()
    await workflowsTab.close()
  }

  cleanupPersistedWorkflow(workflowName: string): AsyncDisposable {
    const { request, id, apiUrl } = this.comfyPage
    const userData = new UserDataHelper(request, id, apiUrl)
    return {
      [Symbol.asyncDispose]: () =>
        userData.delete(`workflows/${workflowName}.json`)
    }
  }

  async deleteWorkflow(
    workflowName: string,
    whenMissing: 'ignoreMissing' | 'throwIfMissing' = 'ignoreMissing'
  ) {
    // Open workflows tab
    const { workflowsTab } = this.comfyPage.menu
    await workflowsTab.open()

    // Action to take if workflow missing
    if (whenMissing === 'ignoreMissing') {
      const workflows = await workflowsTab.getTopLevelSavedWorkflowNames()
      if (!workflows.includes(workflowName)) return
    }

    // Delete workflow
    await workflowsTab.getPersistedItem(workflowName).click({ button: 'right' })
    await this.comfyPage.contextMenu.clickMenuItem('Delete')
    await this.comfyPage.nextFrame()
    await this.comfyPage.confirmDialog.delete.click()

    // Clear toast & close tab
    await this.comfyPage.toast.closeToasts(1)
    await workflowsTab.close()
  }

  async getUndoQueueSize(): Promise<number | undefined> {
    return this.comfyPage.page.evaluate(() => {
      const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow
      return workflow?.changeTracker.undoQueue.length
    })
  }

  async waitForHistorySettled(): Promise<void> {
    await this.comfyPage.page.waitForFunction(() => {
      const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow
      const tracker = workflow?.changeTracker as ChangeTracker | undefined
      return tracker && !tracker.squashState.isPending.value
    })
  }

  async getChangeCount(): Promise<number | undefined> {
    return this.comfyPage.page.evaluate(() => {
      const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow
      return workflow?.changeTracker.changeCount
    })
  }

  async getRedoQueueSize(): Promise<number | undefined> {
    return this.comfyPage.page.evaluate(() => {
      const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow
      return workflow?.changeTracker.redoQueue.length
    })
  }

  async waitForActiveWorkflow(): Promise<void> {
    await this.comfyPage.page.waitForFunction(
      () =>
        (window.app!.extensionManager as WorkspaceStore).workflow
          .activeWorkflow !== null
    )
  }

  async getActiveWorkflowPath(): Promise<string | undefined> {
    return this.comfyPage.page.evaluate(() => {
      return (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow?.path
    })
  }

  async getActiveWorkflowActiveAppMode(): Promise<AppMode | null | undefined> {
    return this.comfyPage.page.evaluate(() => {
      return (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow?.activeMode
    })
  }

  async getActiveWorkflowInitialMode(): Promise<AppMode | null | undefined> {
    return this.comfyPage.page.evaluate(() => {
      return (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow?.initialMode
    })
  }

  async getLinearModeFromGraph(): Promise<boolean | undefined> {
    return this.comfyPage.page.evaluate(() => {
      return window.app!.rootGraph.extra.linearMode as boolean | undefined
    })
  }

  async getOpenWorkflowCount(): Promise<number> {
    return this.comfyPage.page.evaluate(() => {
      return (window.app!.extensionManager as WorkspaceStore).workflow.workflows
        .length
    })
  }

  async isCurrentWorkflowModified(): Promise<boolean | undefined> {
    return this.comfyPage.page.evaluate(() => {
      return (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow?.isModified
    })
  }

  async openPersistedWorkflow(workflowName: string): Promise<void> {
    await this.comfyPage.page.evaluate(async (name) => {
      const store = (window.app!.extensionManager as WorkspaceStore).workflow
      await store.syncWorkflows()
      const workflow =
        store.getWorkflowByPath(`workflows/${name}.json`) ??
        store.persistedWorkflows.find(
          (candidate) =>
            candidate.filename === name ||
            candidate.path.endsWith(`${name}.json`)
        )
      if (!workflow) {
        throw new Error(`Persisted workflow not found: ${name}`)
      }
      await store.openWorkflow(workflow)
    }, workflowName)
    await this.waitForWorkflowIdle()
    await this.comfyPage.vueNodes.waitForNodes()
  }

  async waitForWorkflowIdle(timeout = 5000): Promise<void> {
    await this.comfyPage.page.waitForFunction(
      () =>
        !(window.app?.extensionManager as WorkspaceStore | undefined)?.workflow
          .isBusy,
      undefined,
      { timeout }
    )
  }

  async switchToTab(tabName: string): Promise<void> {
    const { topbar } = this.comfyPage.menu
    const tab = topbar.getWorkflowTab(tabName)
    await tab.click()
    await expect(tab.and(topbar.getActiveTab())).toBeVisible()
    await this.waitForWorkflowIdle()
  }

  /** A saved workflow's tab, opened and confirmed unmodified with no `*` title. */
  async expectTabOpensAsSaved(tabName: string): Promise<void> {
    await this.switchToTab(tabName)
    await expect
      .poll(() => this.comfyPage.menu.topbar.getActiveTabName())
      .toBe(tabName)
    await expect.poll(() => this.isCurrentWorkflowModified()).toBe(false)
    await expect.poll(() => this.comfyPage.page.title()).not.toMatch(/^\*/)
  }

  /** Node ids on the live graph, read from LiteGraph rather than the DOM. */
  getGraphNodeIds(): Promise<string[]> {
    return this.comfyPage.page.evaluate(() =>
      window.app!.graph.nodes.map((node) => String(node.id))
    )
  }

  /** A blank workflow tab, with an empty graph confirmed before returning. */
  async newBlankWorkflow(): Promise<void> {
    await this.comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect.poll(() => this.getGraphNodeIds()).toEqual([])
  }

  /**
   * Opens a new workflow tab, confirms it switched to an empty graph, then
   * returns to the tab that was active beforehand.
   */
  async openNewTabThenReturn(): Promise<void> {
    const { topbar } = this.comfyPage.menu
    const originalTabIndex = (await topbar.getTabNames()).length - 1
    await expect(
      topbar.getTab(originalTabIndex).and(topbar.getActiveTab())
    ).toBeVisible()
    await topbar.newWorkflowButton.click()
    await expect
      .poll(() => topbar.getTabNames())
      .toHaveLength(originalTabIndex + 2)
    await expect.poll(() => this.getGraphNodeIds()).toEqual([])
    await topbar.getTab(originalTabIndex).click()
    await expect(
      topbar.getTab(originalTabIndex).and(topbar.getActiveTab())
    ).toBeVisible()
    await this.waitForWorkflowIdle()
  }

  async getExportedWorkflow(options: { api: true }): Promise<ComfyApiWorkflow>
  async getExportedWorkflow(options?: {
    api?: false
  }): Promise<ComfyWorkflowJSON>
  async getExportedWorkflow(options?: {
    api?: boolean
  }): Promise<ComfyWorkflowJSON | ComfyApiWorkflow> {
    const api = options?.api ?? false
    return this.comfyPage.page.evaluate(async (api) => {
      return (await window.app!.graphToPrompt())[api ? 'output' : 'workflow']
    }, api)
  }
}
