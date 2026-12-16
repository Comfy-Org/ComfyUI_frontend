import { expect } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'

import { Topbar } from '@e2e/fixtures/components/Topbar'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { turn, widget } from '@e2e/fixtures/helpers/miniMaxTurn'
import {
  workflowId,
  workflow,
  base,
  restored,
  note,
  values,
  pairedDefinitions,
  scenarios
} from '@e2e/fixtures/data/agent/miniMaxMissing'
for (const { shape, attached, missing } of scenarios) {
  test(
    `${shape} ${missing ? 'missing' : 'available'} ${attached ? 'attached' : 'detached'}`,
    {
      tag: ['@cloud', '@agent', '@vue-nodes'],
      annotation: {
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5304'
      }
    },
    async ({ page, agentFlagEnabled }) => {
      test.setTimeout(90000)
      const definitions = shape === 'object' ? restored : pairedDefinitions
      const controls =
        shape === 'object'
          ? values
          : [
              { key: 'a', value: '17' },
              { key: 'b', value: '42' }
            ]
      const seed = workflow(shape)
      const catalog = {
        types: { [note]: { widget_order: ['memo'] } }
      }
      const host = new HostDoc(workflowId, structuredClone(seed), catalog)
      const socket = new AgentFollowerHostSocket(
        page,
        workflowId,
        host,
        'apply'
      )
      await socket.install()
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: missing ? base : restored
      })
      const saved = await mockSavedWorkflowPersistence(page, workflowId)
      await mockAgentSavedWorkflowSidebarFile(page, workflowId, saved)
      await loadSeedIntoActiveTab(page, seed)
      const field = (name: string) => widget(page, name)
      await expect(field('memo')).toBeVisible()
      if (shape !== 'object')
        expect(
          await page.evaluate(() => {
            const n = window.app!.graph.nodes.find(
              (node) => String(node.id) === '1'
            )
            return (
              n?.has_errors === true &&
              !n.isVirtualNode &&
              !!n.last_serialization
            )
          })
        ).toBe(true)
      const topbar = new Topbar(page)
      const name = 'Motion test'
      for (const { key, value } of controls) {
        if (missing) await expect(field(key)).toHaveCount(0)
        else await expect(field(key)).toHaveValue(value)
      }
      await topbar.saveWorkflowAs(name)
      async function checkFile(memo: string) {
        await expect.poll(() => saved.savedContent()).toContain(memo)
        const file = zComfyWorkflow.parse(
          JSON.parse(saved.savedContent() ?? '{}')
        )
        expect(file.nodes.find((n) => n.type === note)?.widgets_values).toEqual(
          [memo]
        )
        if (shape !== 'object') {
          const node = file.nodes.find((n) => n.id === 1)
          expect(node?.widgets_values).toEqual([17, 42])
          if (shape === 'named')
            expect(node?.widgets_values_named).toEqual({ a: 17, b: 42 })
          else expect(node).not.toHaveProperty('widgets_values_named')
          return file
        }
        for (const { type, key, value } of values) {
          const node = file.nodes.find((n) => n.type === type)
          expect
            .soft(
              missing ? node?.widgets_values : node?.widgets_values_named,
              type + ' ' + memo
            )
            .toEqual({ [key]: value })
        }
        return file
      }
      await checkFile('original')
      if (attached) await turn(page, socket, false)
      await field('memo').fill('edited')
      await field('memo').blur()
      await page.keyboard.press('ControlOrMeta+s')
      const persisted = await checkFile('edited')
      await page.route('**/api/object_info', (route) =>
        route.fulfill({ json: definitions })
      )
      if (!attached) {
        socket.addWorkflow(
          workflowId,
          new HostDoc(
            workflowId,
            { nodes: persisted.nodes, links: persisted.links },
            catalog
          )
        )
      }
      const beforeReload = socket.subscribeCount()
      const gets = saved.servedContentGets()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await topbar.getWorkflowTab(name).click()
      await expect.poll(saved.servedContentGets).toBeGreaterThan(gets)
      await expect(field('memo')).toHaveValue('edited')
      for (const { key, value } of controls)
        await expect.soft(field(key)).toHaveValue(value)
      await turn(page, socket, true, beforeReload)
      await expect(field('memo')).toHaveValue('edited')
      for (const { key, value } of controls)
        await expect(field(key)).toHaveValue(value)
    }
  )
}
