import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'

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
  migratedHostAgentText,
  migratedHostAgentWrite,
  migratedHostCatalog,
  migratedHostEditedText,
  migratedHostInsertOp,
  migratedHostNodeDefs,
  migratedHostWorkflow
} from '@e2e/fixtures/data/agent/agentMigratedHostValue'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'

const WORKFLOW_ID = 'f5168152-0000-4000-8000-000000000001'
const MESSAGE_ID = 'f5168152-0000-4000-8000-000000000002'
const THREAD_ID = 'f5168152-0000-4000-8000-000000000003'
const REOPENED_MESSAGE_ID = 'f5168152-0000-4000-8000-000000000004'
const REOPENED_THREAD_ID = 'f5168152-0000-4000-8000-000000000005'
const DRIFT = /agent_crdt_promoted_widget_order_drift/
const INBOUND_MISMATCH =
  /agent_graph_host_widgets_mismatch|opaque widget values for/

/** The workflow the person already has open before the Agent inserts. */
const ATTACHED_WORKFLOW: WorkflowJSON = {
  nodes: [
    {
      id: 1,
      type: 'LoadImage',
      pos: [0, 0],
      size: [240, 320],
      inputs: [],
      outputs: [
        { name: 'IMAGE', type: 'IMAGE', links: [] },
        { name: 'MASK', type: 'MASK', links: [] }
      ],
      widgets_values: ['synthetic-left.png', 'image']
    }
  ],
  links: []
}

interface Counts {
  stored: number | null
  declared: number | null
}

function documentHost(host: HostDoc) {
  const projected = host.projection() as unknown as {
    nodes: { type: string; widgets_values?: unknown }[]
    definitions?: { subgraphs?: { id: string; inputs: unknown[] }[] }
  }
  const definitions = projected.definitions?.subgraphs ?? []
  const node = projected.nodes.find(({ type }) =>
    definitions.some(({ id }) => id === type)
  )
  const definition = definitions.find(({ id }) => id === node?.type)
  return { node, definition }
}

function documentCounts(host: HostDoc): Counts {
  const { node, definition } = documentHost(host)
  return {
    stored: Array.isArray(node?.widgets_values)
      ? node.widgets_values.length
      : null,
    declared: definition?.inputs.length ?? null
  }
}

function documentText(host: HostDoc): unknown {
  const { node } = documentHost(host)
  return Array.isArray(node?.widgets_values)
    ? node.widgets_values[0]
    : undefined
}

function livePromotedNames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const host = window.app!.graph.nodes.find((node) => node.isSubgraphNode())
    return (host?.inputs ?? [])
      .filter((input) => input.widgetId || input.widget)
      .map((input) => input.name)
  })
}

function savedHostValues(content: string | undefined): unknown[] | undefined {
  if (content === undefined) return undefined
  const saved = JSON.parse(content) as {
    nodes: { type: string; widgets_values?: unknown[] }[]
    definitions?: { subgraphs?: { id: string }[] }
  }
  const ids = new Set((saved.definitions?.subgraphs ?? []).map(({ id }) => id))
  return saved.nodes.find(({ type }) => ids.has(type))?.widgets_values
}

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
  await expect.poll(() => hostSocket.subscribeCount()).toBeGreaterThan(before)
  hostSocket.send({
    type: 'agent_message_done',
    data: { message_id: messageId, thread_id: threadId }
  })
  await panel.expectTurnSettled()
}

test.describe(
  'FRONT-5168: editing a promoted control after the Agent migrates a legacy proxy entry',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5168'
    }
  },
  () => {
    for (const arrival of ['incremental', 'complete'] as const) {
      test(`${arrival}: the edit is saved and survives reopening`, async ({
        page,
        agentFlagEnabled
      }) => {
        test.setTimeout(120_000)
        const host = new HostDoc(
          WORKFLOW_ID,
          arrival === 'complete' ? migratedHostWorkflow : ATTACHED_WORKFLOW,
          migratedHostCatalog
        )
        const hostSocket = new AgentFollowerHostSocket(
          page,
          WORKFLOW_ID,
          host,
          'apply'
        )
        await hostSocket.install()
        const drift: string[] = []
        const inbound: string[] = []
        page.on('console', (message) => {
          if (DRIFT.test(message.text())) drift.push(message.text())
          if (INBOUND_MISMATCH.test(message.text()))
            inbound.push(message.text())
        })
        await bootAgentApp(page, agentFlagEnabled, {
          objectInfo: migratedHostNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: MESSAGE_ID,
              thread_id: THREAD_ID,
              workflow_id: WORKFLOW_ID
            })
          }
        })
        const saved = await mockSavedWorkflowPersistence(page, WORKFLOW_ID)
        await mockAgentSavedWorkflowSidebarFile(page, WORKFLOW_ID, saved)
        await loadSeedIntoActiveTab(
          page,
          arrival === 'complete' ? migratedHostWorkflow : ATTACHED_WORKFLOW
        )
        await promptAndAttach(
          page,
          hostSocket,
          'Add an image edit step',
          MESSAGE_ID,
          THREAD_ID
        )
        const observed: Record<string, unknown> = {}

        if (arrival === 'incremental') {
          await test.step('the Agent inserts the host into the attached workflow', async () => {
            const { update, outcomes } = host.applyWire([
              migratedHostInsertOp()
            ])
            expect(outcomes.map(({ outcome }) => outcome)).toEqual(['applied'])
            hostSocket.send(update!)
            await expect
              .poll(async () => (await livePromotedNames(page)).length)
              .toBeGreaterThan(0)
          })
        }
        observed.atArrival = {
          ...documentCounts(host),
          live: await livePromotedNames(page)
        }

        await test.step('the Agent writes the promoted text', async () => {
          const { update, outcomes } = host.applyWire([
            migratedHostAgentWrite(arrival)
          ])
          expect(outcomes.map(({ outcome }) => outcome)).toEqual(['applied'])
          hostSocket.send(update!)
          await expect
            .soft(page.getByRole('textbox', { name: 'prompt', exact: true }))
            .toHaveValue(migratedHostAgentText)
        })

        observed.afterAgentWrite = {
          ...documentCounts(host),
          live: await livePromotedNames(page),
          visible: await page
            .getByRole('textbox', { name: 'prompt', exact: true })
            .inputValue(),
          inboundMismatchReports: inbound.length
        }

        const text = page.getByRole('textbox', { name: 'prompt', exact: true })

        await test.step('the person edits the visible text', async () => {
          await text.fill(migratedHostEditedText)
          await text.blur()
          await nextFrame(page)
          await nextFrame(page)
        })

        observed.afterEdit = {
          ...documentCounts(host),
          live: await livePromotedNames(page),
          documentText: documentText(host),
          driftReports: drift.length
        }

        const savedName = `Migrated host ${arrival}`
        const topbar = new Topbar(page)

        await test.step('save', () => topbar.saveWorkflowAs(savedName))

        observed.saved = savedHostValues(saved.savedContent())
        test.info().annotations.push({
          type: 'observed counts',
          description: JSON.stringify(observed)
        })

        await test.step('the edit is visible and stored in the document and the saved file', async () => {
          await expect.soft(text).toHaveValue(migratedHostEditedText)
          await expect.soft
            .poll(() => documentText(host))
            .toBe(migratedHostEditedText)
          expect
            .soft(savedHostValues(saved.savedContent()))
            .toContain(migratedHostEditedText)
          expect.soft(drift).toEqual([])
        })

        await test.step('reopen and reattach', async () => {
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
            workflow_id: WORKFLOW_ID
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
          test.info().annotations.push({
            type: 'observed after reopen',
            description: JSON.stringify({
              ...documentCounts(host),
              live: await livePromotedNames(page),
              visible: await text.inputValue(),
              documentText: documentText(host),
              driftReports: drift.length,
              inboundMismatchReports: inbound.length
            })
          })
          await expect.soft(text).toHaveValue(migratedHostEditedText)
          expect.soft(documentText(host)).toBe(migratedHostEditedText)
        })
      })
    }
  }
)
