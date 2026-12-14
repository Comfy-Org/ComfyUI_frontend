import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  declaredHostSeed,
  demotedHostCatalog,
  demotedHostDocSeed,
  demotedHostDocText,
  demotedHostEditedText,
  demotedHostMessageId,
  demotedHostThreadId,
  demotedHostWorkflowId
} from '@e2e/fixtures/data/agent/agentFollowerDemotedHostInput'
import {
  AGENT_SUBGRAPH_HOST_ID,
  agentSubgraphNodeDefs
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { withStoredHostValues } from '@e2e/fixtures/data/agent/promotedExtraStoredValue'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { subgraphHostWidgets } from '@e2e/fixtures/utils/subgraphHostInputs'

const REOPENED_MESSAGE_ID = 'c2827000-0000-4000-8000-000000000004'
const REOPENED_THREAD_ID = 'c2827000-0000-4000-8000-000000000005'
const REOPENED_TITLE = 'Subgraph after Agent reattachment'
const DRIFT = /agent_crdt_promoted_widget_order_drift/

test.describe(
  'FRONT-5168: editing a promoted widget when the document stores one more value than the host promotes',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5168'
    }
  },
  () => {
    async function promptAndAttach(
      page: Page,
      hostSocket: AgentFollowerHostSocket,
      prompt: string,
      messageId: string,
      threadId: string
    ) {
      const before = hostSocket.subscribeCount()
      const panel = new AgentPanel(page)
      await panel.open()
      await panel.sendMessage(prompt)
      await expect(panel.userMessageBubbles.last()).toHaveText(prompt)
      await expect(panel.sendingSpinner).toHaveCount(0)
      await expect
        .poll(() => hostSocket.subscribeCount())
        .toBeGreaterThan(before)
      hostSocket.send({
        type: 'agent_message_done',
        data: {
          message_id: messageId,
          thread_id: threadId
        }
      })
      await panel.expectTurnSettled()
    }

    async function expectCanvasWidgets(page: Page, expectedText: string) {
      await expect
        .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
        .toEqual([
          ['text', expectedText],
          ['seed', demotedHostDocSeed]
        ])
    }

    function editText(page: Page) {
      return page.evaluate(
        ([id, text]) => {
          const widget = window
            .app!.graph.nodes.find((n) => String(n.id) === String(id))
            ?.widgets?.find((w) => w.name === 'text')
          if (!widget) throw new Error('no promoted text widget')
          widget.value = text
        },
        [AGENT_SUBGRAPH_HOST_ID, demotedHostEditedText] as const
      )
    }

    function hostText(host: HostDoc) {
      const values = host
        .projection()
        .nodes.find(
          (n) => Number(n.id) === AGENT_SUBGRAPH_HOST_ID
        )?.widgets_values
      return Array.isArray(values) ? values[0] : undefined
    }

    for (const { name, storedValues, refused } of [
      { name: 'control: two stored values', storedValues: 2, refused: false },
      { name: 'three stored values', storedValues: 3, refused: true }
    ]) {
      test(name, async ({ page, agentFlagEnabled }) => {
        test.setTimeout(90_000)
        const host = new HostDoc(
          demotedHostWorkflowId,
          withStoredHostValues(declaredHostSeed(), storedValues),
          demotedHostCatalog
        )
        const hostSocket = new AgentFollowerHostSocket(
          page,
          demotedHostWorkflowId,
          host,
          'apply'
        )
        await hostSocket.install()
        const reports: string[] = []
        page.on('console', (message) => {
          if (DRIFT.test(message.text())) reports.push(message.text())
        })
        await bootAgentApp(page, agentFlagEnabled, {
          objectInfo: agentSubgraphNodeDefs,
          vueNodes: true,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: demotedHostMessageId,
              thread_id: demotedHostThreadId,
              workflow_id: demotedHostWorkflowId
            })
          }
        })
        const saved = await mockSavedWorkflowPersistence(
          page,
          demotedHostWorkflowId
        )
        await mockAgentSavedWorkflowSidebarFile(
          page,
          demotedHostWorkflowId,
          saved
        )
        await loadSeedIntoActiveTab(page, declaredHostSeed())
        await promptAndAttach(
          page,
          hostSocket,
          'Have a look at this workflow',
          demotedHostMessageId,
          demotedHostThreadId
        )
        await expectCanvasWidgets(page, demotedHostDocText)

        const savedName = 'Promoted widget reload'
        const topbar = new Topbar(page)
        // Save before editing so the file cannot carry the edit on its own.
        await topbar.saveWorkflowAs(savedName)
        const rejection = page.getByText(
          enMessages.agent.editRejected.widgetWrite
        )

        await test.step('edit the promoted text by hand', () => editText(page))

        if (refused) {
          await test.step('the edit is refused and the document keeps its text', async () => {
            await expect.poll(() => reports.length).toBe(1)
            await expect(rejection.first()).toBeVisible()
            expect(hostText(host)).toBe(demotedHostDocText)
          })

          await test.step('the canvas still shows the unsaved edit', async () => {
            expect(
              await subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID)
            ).toEqual([
              ['text', demotedHostEditedText],
              ['seed', demotedHostDocSeed]
            ])
          })
        } else {
          await test.step('the edit is saved to the document', async () => {
            await expect.poll(() => hostText(host)).toBe(demotedHostEditedText)
            expect(reports).toEqual([])
            await expect(rejection).toHaveCount(0)
          })
        }

        await test.step('reopen the saved workflow and reattach to its Agent document', async () => {
          // The title is only on the host. Seeing it proves the reopened
          // canvas applied catch-up before we read the promoted text.
          host.apply([
            {
              op: 'set_node_field',
              node_id: AGENT_SUBGRAPH_HOST_ID,
              field: 'title',
              value: REOPENED_TITLE
            }
          ])
          const previousGets = saved.servedContentGets()
          await page.reload({ waitUntil: 'domcontentloaded' })
          await expect(topbar.getWorkflowTab(savedName)).toBeVisible({
            timeout: 30_000
          })
          await topbar.getWorkflowTab(savedName).click()
          await expect
            .poll(saved.servedContentGets)
            .toBeGreaterThan(previousGets)
          await mockAgentTurnApi(page, {
            message_id: REOPENED_MESSAGE_ID,
            thread_id: REOPENED_THREAD_ID,
            workflow_id: demotedHostWorkflowId
          })
          const panel = new AgentPanel(page)
          await panel.open()
          await panel.newChatButton.click()
          await expect(panel.composer).toBeEditable()
          await promptAndAttach(
            page,
            hostSocket,
            'Check the reopened workflow',
            REOPENED_MESSAGE_ID,
            REOPENED_THREAD_ID
          )
          const expectedText = refused
            ? demotedHostDocText
            : demotedHostEditedText
          await expect(
            page.getByText(REOPENED_TITLE, { exact: true })
          ).toBeVisible()
          await expectCanvasWidgets(page, expectedText)
          await expect(
            page.getByRole('textbox', { name: 'text', exact: true })
          ).toHaveValue(expectedText)
        })
      })
    }
  }
)
