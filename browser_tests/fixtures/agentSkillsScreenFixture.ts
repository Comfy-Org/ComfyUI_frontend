import type {
  AgentBuiltinSkillListResponse,
  AgentRunMode,
  AgentSkill,
  AgentSkillListResponse,
} from '@comfyorg/ingest-types'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

import { agentTest, bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_COMPOSER_THREAD_ID,
  agentComposerRunMode,
  createAgentComposerConversation,
  createAgentComposerThreadList,
} from '@e2e/fixtures/data/agent/agentComposerPerformance'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { TestIds } from '@e2e/fixtures/selectors'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

export const EXISTING_SKILL: AgentSkill = {
  id: 'landscape-skill-id',
  name: 'landscape',
  description: 'Compose a wide landscape with balanced daylight.',
  body: 'Prefer 16:9 framing and clean natural lighting.',
  body_hash: 'a'.repeat(64),
  created_at: '2026-11-22T00:00:00Z',
  updated_at: '2026-11-22T00:00:00Z',
}

export const BUDGET_409_MESSAGE = 'total size 25601 exceeds 25600 by 1'

const EMPTY_BUILTIN_SKILLS: AgentBuiltinSkillListResponse = { skills: [] }
const DEFAULT_RUN_MODE: AgentRunMode = {
  mode: 'ask_approval',
  credit_limit: null,
}

type AgentSkillsScreenFixtures = {
  initialSkillList: AgentSkillListResponse
  publishConflictMessage: string | null
  restoredThread: boolean
  postedMessages: string[]
  agentPanel: AgentPanel
  workflowTabs: Locator
  openSkillsScreen: () => Promise<void>
}

export const agentSkillsScreenTest =
  agentTest.extend<AgentSkillsScreenFixtures>({
    initialSkillList: [{ skills: [] }, { option: true }],
    publishConflictMessage: [null, { option: true }],
    restoredThread: [false, { option: true }],
    postedMessages: async ({ browserName: _browserName }, use) => {
      await use([])
    },
    workflowTabs: async ({ page }, use) => {
      await use(page.getByTestId(TestIds.topbar.workflowTab))
    },
    agentPanel: async (
      {
        page,
        initialSkillList,
        publishConflictMessage,
        restoredThread,
        postedMessages,
      },
      use,
    ) => {
      const messages = restoredThread ? createAgentComposerConversation(1) : []
      const threads = restoredThread
        ? createAgentComposerThreadList(messages)
        : emptyAgentThreadList()
      const skillsResponse: AgentSkillListResponse = initialSkillList

      if (restoredThread) {
        await page.addInitScript(
          ({ key, threadId }) => localStorage.setItem(key, threadId),
          {
            key: StorageKeys.agentThread(agentStorageScope()),
            threadId: AGENT_COMPOSER_THREAD_ID,
          },
        )
      }

      await bootAgentApp(page, true, {
        beforeNavigate: async (bootPage) => {
          await bootPage.route('**/api/experiment/models', (route) =>
            route.fulfill(jsonRoute([])),
          )
          await bootPage.route('**/api/agent/threads?*', (route) =>
            route.fulfill(jsonRoute(threads)),
          )
          await bootPage.route('**/api/agent/run-mode', (route) =>
            route.fulfill(
              jsonRoute(
                restoredThread ? agentComposerRunMode : DEFAULT_RUN_MODE,
              ),
            ),
          )
          await bootPage.route('**/api/agent/threads/*/messages', (route) => {
            if (route.request().method() === 'POST') {
              postedMessages.push(route.request().postData() ?? '')
              return route.fulfill({ status: 202, json: {} })
            }
            return route.fulfill(jsonRoute(messages))
          })
          await bootPage.route('**/api/agent/skills', (route) => {
            if (route.request().method() === 'POST') {
              if (publishConflictMessage !== null) {
                return route.fulfill({
                  status: 409,
                  json: { error: publishConflictMessage },
                })
              }
              return route.fulfill(jsonRoute(EXISTING_SKILL))
            }
            return route.fulfill(jsonRoute(skillsResponse))
          })
          await bootPage.route('**/api/agent/skills/builtin', (route) =>
            route.fulfill(jsonRoute(EMPTY_BUILTIN_SKILLS)),
          )
        },
      })

      const panel = new AgentPanel(page)
      await panel.open()
      if (restoredThread) {
        await expect(panel.userMessageBubbles).toHaveCount(1)
      }
      await use(panel)
    },
    openSkillsScreen: async ({ page, agentPanel }, use) => {
      await use(async () => {
        await agentPanel.root
          .getByRole('button', { name: enMessages.agent.addToPrompt })
          .click()
        const skillsTrigger = page.getByRole('menuitem', {
          name: enMessages.agent.skills,
          exact: true,
        })
        await skillsTrigger.focus()
        await page.keyboard.press('ArrowRight')
        const submenu = page.getByRole('menu', {
          name: enMessages.agent.skills,
          exact: true,
        })
        await expect(submenu).toBeVisible()
        const manageSkills = submenu.getByRole('menuitem', {
          name: enMessages.agent.manageSkills,
          exact: true,
        })
        await manageSkills.click()
        await expect(
          agentPanel.root.getByRole('heading', {
            name: enMessages.agent.skills,
            exact: true,
          }),
        ).toBeVisible()
      })
    },
  })
