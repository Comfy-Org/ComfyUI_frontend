import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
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
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { subgraphHostWidgets } from '@e2e/fixtures/utils/subgraphHostInputs'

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
    async function bind(
      page: Page,
      hostSocket: AgentFollowerHostSocket,
      expectedText: string
    ) {
      const seed = declaredHostSeed()
      await loadSeedIntoActiveTab(page, seed)
      const panel = new AgentPanel(page)
      await panel.open()
      await panel.sendMessage('Have a look at this workflow')
      await hostSocket.waitForSubscribe()
      hostSocket.send({
        type: 'agent_message_done',
        data: {
          message_id: demotedHostMessageId,
          thread_id: demotedHostThreadId
        }
      })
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
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: demotedHostMessageId,
              thread_id: demotedHostThreadId,
              workflow_id: demotedHostWorkflowId
            })
            await mockWorkflowPersistence(page, demotedHostWorkflowId)
          }
        })
        await bind(page, hostSocket, demotedHostDocText)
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
      })
    }
  }
)
