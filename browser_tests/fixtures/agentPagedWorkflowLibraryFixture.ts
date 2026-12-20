import type { AgentRunMode } from '@comfyorg/ingest-types'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentTest,
  BLANK_WORKFLOW,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import {
  AgentWorkflowChatsMock,
  CLOUD_WORKFLOW_PAGE_SIZE,
} from '@e2e/fixtures/helpers/agentWorkflowChats'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const CHATTED = {
  name: 'Later Study',
  id: 'f2c1a4e8-3b6d-4c9a-8e71-5d0b9a3c2e14',
}
const NEVER_CHATTED = {
  name: 'Fresh Study',
  id: '0a7d3e59-c1b2-4f86-9d4e-7b2c8a1f6e03',
}
const CHATTED_THREAD = 'b6e4d2c8-9a17-4f3e-8c5b-1d7a0e9f2b46'

/**
 * A Cloud workflow library whose two open tabs are listed after
 * `fillerCount` other workflows, so with a full first page they sit on the
 * second `offset` page of `/api/workflows`. One tab has a chat; the other
 * has never been chatted in.
 */
class PagedWorkflowLibrary {
  readonly panel: AgentPanel
  readonly topbar: Topbar
  readonly chatted = CHATTED
  readonly neverChatted = NEVER_CHATTED
  readonly chattedRequest = `${CHATTED.name} existing request`
  readonly chats: AgentWorkflowChatsMock

  constructor(
    private readonly page: Page,
    fillerCount: number,
  ) {
    this.panel = new AgentPanel(page)
    this.topbar = new Topbar(page)
    const filler = Array.from({ length: fillerCount }, (_, index) => ({
      name: `Archive ${index + 1}`,
      id: `9e1b7c3a-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    }))
    this.chats = new AgentWorkflowChatsMock({
      workflows: [
        ...filler,
        { ...CHATTED, content: BLANK_WORKFLOW },
        { ...NEVER_CHATTED, content: BLANK_WORKFLOW },
      ],
      threads: [
        agentThreadSummary(CHATTED_THREAD, `${CHATTED.name} chat`, {
          workflow_id: CHATTED.id,
          preview: this.chattedRequest,
        }),
      ],
      transcripts: {
        [CHATTED_THREAD]: agentUserTranscript(
          CHATTED_THREAD,
          CHATTED.id,
          this.chattedRequest,
        ),
      },
    })
  }

  async routeChats(): Promise<void> {
    await this.chats.route(this.page)
    const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
    await this.page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute(runMode)),
    )
    await this.page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute([])),
    )
  }

  /** Opens both saved workflows as tabs, leaving the never-chatted one active. */
  async openBothTabs(): Promise<void> {
    const sidebar = new WorkflowsSidebarTab(this.page)
    await sidebar.open()
    await sidebar.getPersistedItem(CHATTED.name).click()
    await expect(this.tab(CHATTED.name)).toBeVisible()
    await sidebar.getPersistedItem(NEVER_CHATTED.name).click()
    await expect(this.activeTab(NEVER_CHATTED.name)).toBeVisible()
    await sidebar.close()
  }

  tab(name: string) {
    return this.topbar.getWorkflowTab(name)
  }

  activeTab(name: string) {
    return this.tab(name).and(this.topbar.getActiveTab())
  }

  chatOpenFailure(name: string) {
    return this.panel.root.getByRole('alert').filter({
      hasText: enMessages.agent.followedChatOpenFailed.replace(
        '{workflowName}',
        name,
      ),
    })
  }
}

export const pagedWorkflowLibraryTest = agentTest.extend<{
  workflowLibraryFillerCount: number
  workflowLibrary: PagedWorkflowLibrary
}>({
  workflowLibraryFillerCount: [CLOUD_WORKFLOW_PAGE_SIZE, { option: true }],
  workflowLibrary: async (
    { page, agentFlagEnabled, workflowLibraryFillerCount },
    use,
  ) => {
    const library = new PagedWorkflowLibrary(page, workflowLibraryFillerCount)
    await bootAgentApp(page, agentFlagEnabled, {
      beforeNavigate: () => library.routeChats(),
    })
    await library.panel.open()
    await library.openBothTabs()
    await use(library)
  },
})
