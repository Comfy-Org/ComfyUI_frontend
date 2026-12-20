import type { Locator, Page } from '@playwright/test'
import { z } from 'zod'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

import {
  cloudAppExpect as expect,
  cloudAppFixture,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import type { PersistedDraftPayload } from '@e2e/fixtures/utils/draftStorage'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import type { WorkspaceStore } from '@e2e/types/globals'

const zDraftPayload = z.object({ data: z.string() })
const zTouchedGraph = z.object({ extra: z.object({ e2eTouch: z.unknown() }) })

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const BOOT_FEATURES = {} satisfies RemoteConfig
const BOOT_SETTINGS = {
  'Comfy.TutorialCompleted': true,
  'Comfy.Workflow.Persist': true,
}

function toDraftId({ id }: PersistedDraftPayload): string {
  return id
}

class WorkflowDraftForeignWindowSignInHelper {
  public readonly logoutButton: Locator

  constructor(private readonly page: Page) {
    this.logoutButton = page.getByRole('button', {
      name: 'Logout (E2E Test User)',
    })
  }

  async boot(): Promise<void> {
    await this.bootWindow(this.page)
  }

  async touchGraph(): Promise<string> {
    return await this.page.evaluate(() => {
      const app = window.app!
      const graph = app.rootGraph
      const e2eTouch = crypto.randomUUID()
      graph.extra = { ...graph.extra, e2eTouch }

      const { activeWorkflow } = (app.extensionManager as WorkspaceStore)
        .workflow
      const activeState = activeWorkflow?.activeState
      if (!activeState) throw new Error('no active workflow to persist')

      app.api.dispatchCustomEvent('graphChanged', activeState)
      return e2eTouch
    })
  }

  async getDraftIds(): Promise<string[]> {
    const drafts = await readPersistedDraftPayloads(this.page)
    return drafts.map(toDraftId).sort()
  }

  async hasPersistedTouch(e2eTouch: string): Promise<boolean> {
    const drafts = await readPersistedDraftPayloads(this.page)
    return drafts.some(({ payload }) => {
      const draft = zDraftPayload.safeParse(payload)
      if (!draft.success) return false
      const graph = zTouchedGraph.safeParse(JSON.parse(draft.data.data))
      return graph.success && graph.data.extra.e2eTouch === e2eTouch
    })
  }

  hasWorkspaceContext(): Promise<boolean> {
    return this.page.evaluate(
      () => sessionStorage.getItem('Comfy.Workspace.Current') !== null,
    )
  }

  hasClearedWorkspaceContext(): Promise<boolean> {
    return this.page.evaluate(
      () => sessionStorage.getItem('Comfy.Workspace.Current') === null,
    )
  }

  async triggerForeignWindowAuthChange(): Promise<void> {
    const secondWindow = await this.page.context().newPage()
    await this.bootWindow(secondWindow)
    await secondWindow.evaluate(() => {
      const key = Object.keys(localStorage).find((candidate) =>
        candidate.startsWith('firebase:authUser:'),
      )
      if (!key || !localStorage.getItem(key)) {
        throw new Error('no shared Firebase auth record')
      }

      localStorage.removeItem(key)
    })
  }

  private async bootWindow(page: Page): Promise<void> {
    await mockCloudBoot(page, {
      features: BOOT_FEATURES,
      settings: BOOT_SETTINGS,
    })
    await bootCloud(page)
    await page.goto(APP_URL)
    await waitForCloudApp(page)
    await page.waitForFunction(
      () =>
        !!(window.app!.extensionManager as WorkspaceStore).workflow
          .activeWorkflow?.activeState,
    )
  }
}

export const workflowDraftForeignWindowSignInFixture = cloudAppFixture.extend<{
  workflowDraft: WorkflowDraftForeignWindowSignInHelper
}>({
  workflowDraft: async ({ page }, use) => {
    const workflowDraft = new WorkflowDraftForeignWindowSignInHelper(page)
    await workflowDraft.boot()
    await use(workflowDraft)
  },
})

export { expect }
