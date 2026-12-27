import { expect } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi
} from '@e2e/fixtures/agentPanelFixture'
import { swappedSeeds } from '@e2e/fixtures/data/agent/agentResolvedProxyPlan'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  attachedHostWorkflow,
  migratedHostAgentText,
  migratedHostAgentWrite,
  migratedHostCatalog,
  migratedHostEditedText,
  migratedHostInsertOp,
  migratedHostNodeDefs,
  migratedHostWorkflow
} from '@e2e/fixtures/data/agent/agentMigratedHostValue'
import {
  documentCounts,
  documentText,
  livePromotedNames,
  savedHostValues,
  promptAndAttach
} from '@e2e/fixtures/helpers/agentMigratedHostValue'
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
          arrival === 'complete' ? migratedHostWorkflow : attachedHostWorkflow,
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
          arrival === 'complete' ? migratedHostWorkflow : attachedHostWorkflow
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
          const softExpect = expect.configure({ soft: true })
          await softExpect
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

test.describe(
  'swapped promoted seeds',
  { tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'] },
  () => {
    for (const crossed of [false, true]) {
      test(`verify backing nodes (crossed links: ${crossed})`, async ({
        page,
        agentFlagEnabled
      }) => {
        test.setTimeout(120000)
        const { graph, write } = swappedSeeds(crossed)
        const host = new HostDoc(WORKFLOW_ID, graph, migratedHostCatalog)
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
        await loadSeedIntoActiveTab(page, graph)
        await promptAndAttach(
          page,
          hostSocket,
          'Add an image edit step',
          MESSAGE_ID,
          THREAD_ID
        )

        const { update, outcomes } = host.applyWire([write])
        expect(outcomes.map((o) => o.outcome)).toEqual(['applied'])
        hostSocket.send(update!)
        await expect(
          page.getByRole('textbox', { name: 'prompt', exact: true })
        ).toHaveValue(migratedHostAgentText)
        const seeds = page.getByRole('spinbutton', {
          name: 'noise_seed',
          exact: true
        })
        await expect(seeds).toHaveCount(2)
        const promptSeeds = () =>
          page.evaluate(async () => {
            const { output } = await window.app!.graphToPrompt()
            return Object.fromEntries(
              Object.entries(output)
                .filter(([, n]) => n.class_type === 'RandomNoise')
                .map(([id, n]) => [id, n.inputs.noise_seed])
            )
          })
        const expected = crossed
          ? { '62:25': 777001, '62:125': 424242 }
          : { '62:25': 424242, '62:125': 777001 }
        await expect(seeds.first()).toHaveValue('515151')
        await expect(seeds.last()).toHaveValue('424242')
        await seeds.first().fill('777001')
        await seeds.first().blur()
        await nextFrame(page)
        const savedName = 'Reordered seeds'
        const topbar = new Topbar(page)
        await topbar.saveWorkflowAs(savedName)
        expect.soft(await promptSeeds()).toEqual(expected)
        expect
          .soft(savedHostValues(saved.savedContent())?.slice(-2))
          .toEqual([777001, 424242])
        const previousGets = saved.servedContentGets()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(topbar.getWorkflowTab(savedName)).toBeVisible({
          timeout: 30_000
        })
        await topbar.getWorkflowTab(savedName).click()
        await expect.poll(saved.servedContentGets).toBeGreaterThan(previousGets)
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

        expect.soft(await promptSeeds()).toEqual(expected)
        await expect.soft(seeds.first()).toHaveValue('777001')
        await expect.soft(seeds.last()).toHaveValue('424242')
        expect.soft(drift).toEqual([])
        expect.soft(inbound).toEqual([])
      })
    }
  }
)
