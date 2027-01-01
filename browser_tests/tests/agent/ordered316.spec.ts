import workflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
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
  demotedHostWorkflowId,
} from '@e2e/fixtures/data/agent/agentFollowerDemotedHostInput'
import {
  AGENT_SUBGRAPH_HOST_ID,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { withPositionalHostValues } from '@e2e/fixtures/data/agent/promotedExtraStoredValue'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { subgraphHostWidgets } from '@e2e/fixtures/utils/subgraphHostInputs'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const DRIFT = /agent_crdt_promoted_widget_order_drift/

test.describe(
  'FRONT-5168: editing a promoted widget when the document stores one more value than the host promotes',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5168',
    },
  },
  () => {
    async function promptAndAttach(
      page: Page,
      hostSocket: AgentFollowerHostSocket,
      prompt: string,
      messageId: string,
      threadId: string,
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
          thread_id: threadId,
        },
      })
      await panel.expectTurnSettled()
    }

    async function expectCanvasWidgets(page: Page, expectedText: string) {
      await expect
        .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
        .toEqual([
          ['text', expectedText],
          ['seed', demotedHostDocSeed],
        ])
    }

    function promotedText(page: Page) {
      return page.getByRole('textbox', { name: 'text', exact: true })
    }

    async function editText(page: Page) {
      const widget = promotedText(page)
      await expect(widget).toHaveValue(demotedHostDocText)
      await widget.fill(demotedHostEditedText)
      await widget.blur()
      await nextFrame(page)
    }

    function hostValues(host: HostDoc) {
      return host
        .projection()
        .nodes.find((n) => Number(n.id) === AGENT_SUBGRAPH_HOST_ID)
        ?.widgets_values
    }

    async function runScenario(
      page: Page,
      agentFlagEnabled: boolean,
      scenario: string,
    ) {
      const unsent = scenario !== 'after'
      test.setTimeout(90000)
      const seed = withPositionalHostValues(declaredHostSeed(), 2)
      const local = declaredHostSeed()
      const extra = scenario.startsWith('unbacked')
      if (extra) {
        const definitions = structuredClone(workflow.definitions)
        definitions.subgraphs[0].inputs.push({
          ...definitions.subgraphs[0].inputs[0],
          id: '93a8f11f-4354-4024-b3ee-66e0fb7a8f06',
          name: 'obsolete',
          linkIds: [],
        })
        Object.assign(seed, { definitions })
        Object.assign(local, { definitions: structuredClone(definitions) })
      }
      const node = seed.nodes[0]
      const properties = {
        ...(typeof node.properties === 'object' ? node.properties : {}),
        proxyWidgets: [
          ['10', 'text'],
          ['11', 'control_after_generate'],
          ['11', 'seed'],
        ],
      }
      node.widgets_values = [demotedHostDocText, 'fixed', demotedHostDocSeed]
      if (scenario === 'unique')
        properties.proxyWidgets = [
          ['-1', 'text'],
          ['11', 'control_after_generate'],
          ['-1', 'seed'],
        ]
      if (scenario === 'duplicate')
        properties.proxyWidgets = [
          ['-1', 'text'],
          ['-1', 'text'],
          ['-1', 'seed'],
        ]
      if (extra)
        node.widgets_values = [
          demotedHostDocText,
          'fixed',
          demotedHostDocSeed,
          99,
        ]
      node.properties = properties
      const host = new HostDoc(demotedHostWorkflowId, seed, demotedHostCatalog)
      const hostSocket = new AgentFollowerHostSocket(
        page,
        demotedHostWorkflowId,
        host,
        'apply',
      )
      await hostSocket.install()
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: agentSubgraphNodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: demotedHostMessageId,
            thread_id: demotedHostThreadId,
            workflow_id: demotedHostWorkflowId,
          })
        },
      })
      const saved = await mockSavedWorkflowPersistence(
        page,
        demotedHostWorkflowId,
      )
      await mockAgentSavedWorkflowSidebarFile(
        page,
        demotedHostWorkflowId,
        saved,
      )
      await loadSeedIntoActiveTab(page, local)
      await promptAndAttach(
        page,
        hostSocket,
        'Have a look at this workflow',
        demotedHostMessageId,
        demotedHostThreadId,
      )
      await expectCanvasWidgets(page, demotedHostDocText)

      if (unsent) {
        await promotedText(page).fill(demotedHostEditedText)
        await expect(promotedText(page)).toHaveValue(demotedHostEditedText)
        await nextFrame(page)
        expect(hostValues(host)).toEqual([
          demotedHostDocText,
          'fixed',
          demotedHostDocSeed,
          ...(extra ? [99] : []),
        ])
      }
      if (scenario === 'blur' || scenario === 'undo')
        await promotedText(page).blur()
      if (scenario === 'undo') {
        await page.keyboard.press('ControlOrMeta+z')
        await expect(promotedText(page)).toHaveValue(demotedHostDocText)
      }
      if (scenario === 'mixed' || scenario === 'duplicate') {
        const ops = [
          {
            op: 'set_widget',
            op_id: '1234567890abcdef1234567890abcdef',
            actor: 'agent:probe:turn-1',
            stamp: [1, 'agent:probe:turn-1'],
            base_version: 1,
            node_id: 11,
            widget: 'seed',
            old: 7,
            value: 50,
            promoted: {
              instance_path: ['11'],
              value_index: 1,
              host_widgets_values: [demotedHostDocText, 50],
            },
          },
        ]
        const mixed = host.applyWire(ops)
        if (!mixed.update) throw new Error(JSON.stringify(mixed.outcomes))
        hostSocket.send(mixed.update)
        await nextFrame(page)
        await expect(promotedText(page)).toHaveValue(demotedHostEditedText)
        await expectCanvasWidgets(page, demotedHostEditedText)
      }
      const normalizedText = scenario.endsWith('competing')
        ? 'A competing edit'
        : demotedHostDocText
      const write = host.coalesce(() => {
        host.setDocumentNodeProperties(AGENT_SUBGRAPH_HOST_ID, {})
        host.replaceOpaqueWidgetValues(AGENT_SUBGRAPH_HOST_ID, [
          normalizedText,
          50,
          ...(extra ? [99] : []),
        ])
      })
      hostSocket.send(write.update)
      if (scenario.endsWith('competing')) {
        await expect
          .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
          .toEqual([
            ['text', normalizedText],
            ['seed', 50],
          ])
        expect(hostValues(host)).toEqual([
          normalizedText,
          50,
          ...(extra ? [99] : []),
        ])
        return
      }
      if (scenario === 'undo') {
        await expect
          .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
          .toEqual([
            ['text', demotedHostDocText],
            ['seed', 50],
          ])
        return
      }
      if (unsent) {
        await expect
          .poll(
            async () =>
              (await subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID)).find(
                ([name]) => name === 'seed',
              )?.[1],
          )
          .toBe(50)
        await expect(promotedText(page)).toHaveValue(demotedHostEditedText)
      }
      await expect
        .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
        .toEqual([
          ['text', unsent ? demotedHostEditedText : demotedHostDocText],
          ['seed', 50],
        ])
      if (unsent) {
        await expect(promotedText(page)).toHaveValue(demotedHostEditedText)
        await promotedText(page).blur()
      } else await editText(page)
      await expect
        .poll(() => hostValues(host))
        .toEqual([demotedHostEditedText, 50, ...(extra ? [99] : [])])
      if (scenario === 'blur') {
        const topbar = new Topbar(page)
        const name = 'Ordered host'
        await topbar.saveWorkflowAs(name)
        await expect
          .poll(() => JSON.parse(saved.savedContent() ?? '{}'))
          .toMatchObject({
            nodes: expect.arrayContaining([
              expect.objectContaining({
                id: AGENT_SUBGRAPH_HOST_ID,
                widgets_values: [demotedHostEditedText, 50],
              }),
            ]),
          })
        const before = saved.servedContentGets()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await topbar.getWorkflowTab(name).click()
        await expect.poll(saved.servedContentGets).toBeGreaterThan(before)
        await expect
          .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
          .toEqual([
            ['text', demotedHostEditedText],
            ['seed', 50],
          ])
      }
    }

    for (const scenario of [
      'unbacked',
      'unbacked-competing',
      'after',
      'focused',
      'blur',
      'undo',
      'unique',
      'mixed',
      'duplicate',
      'competing',
    ])
      test(
        'https://github.com/Comfy-Org/comfy-multi-player/issues/316 unsent=' +
          scenario,
        async ({ page, agentFlagEnabled }) => {
          const reports: string[] = []
          page.on('console', (message) => {
            if (DRIFT.test(message.text())) reports.push(message.text())
          })
          await runScenario(page, agentFlagEnabled, scenario)
          await expect
            .poll(
              async () =>
                (await subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID)).find(
                  ([name]) => name === 'seed',
                )?.[1],
            )
            .toBe(50)
          await expect
            .poll(() => reports.length)
            .toBe(Number(scenario !== 'after'))
        },
      )
  },
)
