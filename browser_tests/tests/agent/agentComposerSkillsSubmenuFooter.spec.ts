import type {
  AgentBuiltinSkillListResponse,
  AgentSkillListResponse,
} from '@comfyorg/ingest-types'
import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const USER_SKILLS: AgentSkillListResponse = {
  skills: [],
}

const BUILTIN_SKILLS: AgentBuiltinSkillListResponse = {
  skills: [
    { name: 'batch-generation', description: 'Run a batch of prompts.' },
    { name: 'character-design', description: 'Design consistent characters.' },
    { name: 'comfy-director', description: 'Plan multi-shot sequences.' },
    { name: 'human-figures', description: 'Compose natural human anatomy.' },
    { name: 'product-ad', description: 'Produce commercial product ads.' },
    { name: 'reverse-prompt', description: 'Infer prompts from references.' },
    {
      name: 'shotlist-storyboard',
      description: 'Turn a script into a visual shotlist.',
    },
    { name: 'sound-design', description: 'Generate sound effects and scores.' },
    {
      name: 'video-consistency',
      description: 'Maintain visual coherence across video frames.',
    },
  ],
}

async function scrollMenuList(
  submenu: Locator,
  position: 'top' | 'middle' | 'bottom',
): Promise<{ scrollTop: number; maxScrollTop: number }> {
  return submenu.evaluate((menu, target) => {
    const candidates = [menu, ...menu.querySelectorAll<HTMLElement>('*')]
    const scroller = candidates.find(
      (el) =>
        el.scrollHeight > el.clientHeight &&
        /auto|scroll/.test(getComputedStyle(el).overflowY),
    )
    if (!scroller) {
      throw new Error('Expected a scrollable container inside Skills submenu')
    }
    const maxScrollTop = scroller.scrollHeight - scroller.clientHeight
    scroller.scrollTop =
      target === 'top'
        ? 0
        : target === 'middle'
          ? Math.floor(maxScrollTop / 2)
          : maxScrollTop
    return { scrollTop: scroller.scrollTop, maxScrollTop }
  }, position)
}

async function measureBounds(locator: Locator) {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      top: Math.round(rect.top * 100) / 100,
      bottom: Math.round(rect.bottom * 100) / 100,
      left: Math.round(rect.left * 100) / 100,
      width: Math.round(rect.width * 100) / 100,
      height: Math.round(rect.height * 100) / 100,
    }
  })
}

test.describe(
  'Agent composer Skills submenu footer',
  {
    tag: ['@cloud', '@agent', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-4505',
    },
  },
  () => {
    test('keeps the Manage skills footer fixed while scrolling from top to bottom', async ({
      page,
    }) => {
      await bootAgentApp(page, true, {
        beforeNavigate: async (bootPage) => {
          await bootPage.route('**/api/agent/skills', (route) =>
            route.fulfill(jsonRoute(USER_SKILLS)),
          )
          await bootPage.route('**/api/agent/skills/builtin', (route) =>
            route.fulfill(jsonRoute(BUILTIN_SKILLS)),
          )
        },
      })

      const agentPanel = new AgentPanel(page)
      await agentPanel.open()

      await agentPanel.root
        .getByRole('button', { name: enMessages.agent.addToPrompt })
        .click()
      await page
        .getByRole('menuitem', { name: enMessages.agent.skills, exact: true })
        .click()

      const submenu = page.getByRole('menu', {
        name: enMessages.agent.skills,
        exact: true,
      })
      await expect(submenu).toBeVisible()
      await expect(
        submenu.getByRole('menuitem', {
          name: 'batch-generation',
          exact: true,
        }),
      ).toBeVisible()

      const footer = submenu.getByTestId('skills-submenu-footer')
      await expect(footer).toBeVisible()

      const topScroll = await scrollMenuList(submenu, 'top')
      expect(topScroll.maxScrollTop).toBeGreaterThan(0)
      const footerAtTop = await measureBounds(footer)
      const menuAtTop = await measureBounds(submenu)

      await scrollMenuList(submenu, 'middle')
      const footerAtMiddle = await measureBounds(footer)
      const menuAtMiddle = await measureBounds(submenu)

      const bottomScroll = await scrollMenuList(submenu, 'bottom')
      expect(bottomScroll.scrollTop).toBeGreaterThan(0)
      const footerAtBottom = await measureBounds(footer)
      const menuAtBottom = await measureBounds(submenu)

      expect(footerAtMiddle.top).toBe(footerAtTop.top)
      expect(footerAtBottom.top).toBe(footerAtTop.top)
      expect(footerAtBottom.bottom).toBe(footerAtTop.bottom)
      expect(menuAtMiddle.width).toBe(menuAtTop.width)
      expect(menuAtBottom.width).toBe(menuAtTop.width)
      expect(menuAtBottom.left).toBe(menuAtTop.left)

      const lastSkill = submenu.getByRole('menuitem', {
        name: 'video-consistency',
        exact: true,
      })
      const lastSkillBounds = await measureBounds(lastSkill)
      expect(lastSkillBounds.bottom).toBeLessThanOrEqual(footerAtBottom.top)
    })
  },
)
