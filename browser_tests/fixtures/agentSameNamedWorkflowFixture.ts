import type {
  AgentMessage,
  AgentRunMode,
  AgentTurnAccepted
} from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentTest,
  BLANK_WORKFLOW,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadSummary,
  agentUserTranscript
} from '@e2e/fixtures/data/agent/agentThreadList'
import {
  AgentWorkflowChatsMock,
  CLOUD_WORKFLOW_PAGE_SIZE
} from '@e2e/fixtures/helpers/agentWorkflowChats'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const NAME = 'Portrait Study'
/** The saved file the open tab shows, listed on the second page. */
const TAB_WORKFLOW = '5b8e2f14-7c3a-4d9e-a061-2f4b8c7d9e35'
/** Another Cloud workflow with the same name, listed on the first page. */
const OTHER_WORKFLOW = 'c4a7e1d2-9b3f-4e6a-8d15-7f0c2b9a4e68'
const OTHER_THREAD = '2e9f4b7a-6c1d-4a8e-b3f5-0d7c9e1a2b64'
const OTHER_CHAT = 'Other portrait chat'
const OTHER_REQUEST = 'Brighten the other portrait'
const NEW_THREAD = '7a3c9e1f-4b6d-4f2a-8e0c-5d1b7f9a3c82'
const NEW_MESSAGE = '0f6b2d8e-3a9c-4e7f-b1d5-8c2a6e4f0b97'

/** The other chat's request, which links to its own workflow. */
function referencingTranscript(): AgentMessage[] {
  const [row] = agentUserTranscript(
    OTHER_THREAD,
    OTHER_WORKFLOW,
    `${OTHER_REQUEST} [${NAME}](workflow://${OTHER_WORKFLOW})`
  )
  return [
    {
      ...row,
      content: {
        ...row.content,
        workflow_references: [{ workflow_id: OTHER_WORKFLOW, name: NAME }]
      }
    }
  ]
}

export type SameNamedLibrary = 'two same-named' | 'one named'

/**
 * A Cloud library of 101 workflows whose second `offset` page holds the open
 * tab's own workflow. In the `two same-named` library the first page also
 * lists another workflow under the tab's name, with a chat of its own.
 */
class SameNamedWorkflows {
  readonly panel: AgentPanel
  readonly topbar: Topbar
  readonly name = NAME
  readonly tabWorkflowId = TAB_WORKFLOW
  readonly otherWorkflowId = OTHER_WORKFLOW
  readonly otherChat = OTHER_CHAT
  readonly otherRequest = OTHER_REQUEST
  readonly postedWorkflowIds: (string | undefined)[] = []
  secondPageFails = false
  private readonly chats: AgentWorkflowChatsMock

  constructor(
    private readonly page: Page,
    library: SameNamedLibrary
  ) {
    this.panel = new AgentPanel(page)
    this.topbar = new Topbar(page)
    const other = library === 'two same-named'
    const filler = Array.from(
      { length: CLOUD_WORKFLOW_PAGE_SIZE - (other ? 1 : 0) },
      (_, index) => ({
        name: `Archive ${index + 1}`,
        id: `3d6f9a2c-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
      })
    )
    this.chats = new AgentWorkflowChatsMock({
      workflows: [
        ...filler,
        ...(other ? [{ id: OTHER_WORKFLOW, name: NAME }] : []),
        { id: TAB_WORKFLOW, name: NAME, content: BLANK_WORKFLOW }
      ],
      threads: other
        ? [
            agentThreadSummary(OTHER_THREAD, OTHER_CHAT, {
              workflow_id: OTHER_WORKFLOW,
              preview: OTHER_REQUEST
            })
          ]
        : [],
      transcripts: other
        ? {
            [OTHER_THREAD]: referencingTranscript()
          }
        : {}
    })
  }

  async route(): Promise<void> {
    await this.chats.route(this.page)
    await this.page.route('**/api/workflows?*', (route) =>
      this.secondPageFails &&
      new URL(route.request().url()).searchParams.has('offset')
        ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
        : route.fallback()
    )
    const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
    await this.page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute(runMode))
    )
    await this.page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute([]))
    )
    await this.page.route('**/api/agent/threads/*/messages', (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.fallback()
      const { workflow_id } = zAgentPostMessageRequest.parse(
        request.postDataJSON()
      )
      this.postedWorkflowIds.push(workflow_id)
      const accepted: AgentTurnAccepted & { workflow_id: string } = {
        thread_id: NEW_THREAD,
        message_id: NEW_MESSAGE,
        workflow_id: workflow_id ?? OTHER_WORKFLOW
      }
      return route.fulfill({ ...jsonRoute(accepted), status: 202 })
    })
  }

  /** Waits for a full walk of the listing to read its second page. */
  secondPageRead() {
    return this.page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === '/api/workflows' && url.searchParams.has('offset')
    })
  }

  async openTab(): Promise<void> {
    const sidebar = new WorkflowsSidebarTab(this.page)
    await sidebar.open()
    await sidebar.getPersistedItem(NAME).click()
    await expect(this.activeTab()).toBeVisible()
    await sidebar.close()
  }

  /** The chip in the other chat that opens the other workflow's tab. */
  otherWorkflowChip() {
    return this.panel.root.getByRole('button', {
      name: enMessages.agent.openWorkflowTab.replace('{name}', NAME),
      exact: true
    })
  }

  chatOpenFailure() {
    return this.panel.root.getByRole('alert').filter({
      hasText: enMessages.agent.followedChatOpenFailed.replace(
        '{workflowName}',
        NAME
      )
    })
  }

  activeTab() {
    return this.topbar.getWorkflowTab(NAME).and(this.topbar.getActiveTab())
  }
}

export const sameNamedWorkflowTest = agentTest.extend<{
  sameNamedLibrary: SameNamedLibrary
  sameNamed: SameNamedWorkflows
}>({
  sameNamedLibrary: ['two same-named', { option: true }],
  sameNamed: async ({ page, agentFlagEnabled, sameNamedLibrary }, use) => {
    const library = new SameNamedWorkflows(page, sameNamedLibrary)
    library.secondPageFails = sameNamedLibrary === 'two same-named'
    await bootAgentApp(page, agentFlagEnabled, {
      beforeNavigate: () => library.route()
    })
    const firstWalk = library.secondPageRead()
    await library.panel.open()
    await firstWalk
    await library.openTab()
    await use(library)
  }
})
