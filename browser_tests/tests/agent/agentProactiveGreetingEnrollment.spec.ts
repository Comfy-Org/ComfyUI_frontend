import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { RemoteConfig } from '@/platform/remoteConfig/types'

import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentTest as base } from '@e2e/tests/agent/agentPanelMocks'

const proactiveFeatures = {
  enable_telemetry: true,
  agent_proactive_greeting_assignment: {
    user_id: 'test-user-e2e',
    workspace_id: 'ws-personal',
    group_key: '["test-user-e2e","ws-personal"]',
    variant: 'generic',
  },
} satisfies RemoteConfig

const plainCloudFeatures = {
  ...proactiveFeatures,
  posthog_config: {
    advanced_disable_flags: true,
    opt_out_useragent_filter: true,
  },
} satisfies RemoteConfig

const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('**/api/agent/usage-status', (route) =>
      route.fulfill(jsonRoute({ has_used_agent: false })),
    )
    await page.addInitScript(() => {
      const listeners = new Set<() => void>()
      Object.assign(window, {
        __comfyDesktop2: {
          isRemote: () => true,
          Telemetry: {
            capture: () => undefined,
            proactiveGreetingExperimentVersion: 2,
            getProactiveGreetingAdmission: async () => 'allowed',
            enrollProactiveGreeting: async () => true,
            onProactiveGreetingAdmissionChanged: (listener: () => void) => {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
          },
        },
      })
    })
    await use(page)
  },
})

type EnrollmentWindow = Window & {
  __proactiveGreetingEnrollments?: Record<string, unknown>[]
}

interface UsageStatusGate {
  reads: number
  release: () => void
  released: Promise<void>
}

const hiddenGreetingTest = base.extend<{ usageStatus: UsageStatusGate }>({
  usageStatus: async ({}, use) => {
    let release = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    await use({ reads: 0, release, released })
  },
  page: async ({ page, usageStatus }, use) => {
    await page.route('**/api/agent/usage-status', async (route) => {
      usageStatus.reads += 1
      await usageStatus.released
      // A read the panel abandoned while History was open is already gone.
      await route
        .fulfill(jsonRoute({ has_used_agent: false }))
        .catch(() => undefined)
    })
    await page.addInitScript(() => {
      const enrollments: Record<string, unknown>[] = []
      Object.assign(window, {
        __proactiveGreetingEnrollments: enrollments,
        __comfyDesktop2: {
          isRemote: () => true,
          Telemetry: {
            capture: () => undefined,
            proactiveGreetingExperimentVersion: 2,
            getProactiveGreetingAdmission: async () => 'allowed',
            enrollProactiveGreeting: async (
              properties: Record<string, unknown>,
            ) => {
              enrollments.push(properties)
              return true
            },
            onProactiveGreetingAdmissionChanged: () => () => undefined,
          },
        },
      })
    })
    await use(page)
  },
})

const plainCloudTest = base.extend({
  page: async ({ page }, use) => {
    await page.route('**/api/agent/usage-status', (route) =>
      route.fulfill(jsonRoute({ has_used_agent: false })),
    )
    await page.route('**://t.comfy.org/**', (route) =>
      route.fulfill(jsonRoute({ status: 1 })),
    )
    await use(page)
  },
})

test.describe(
  'Desktop-hosted Cloud proactive Agent greeting',
  {
    tag: ['@cloud', '@agent', '@ui'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/23097',
    },
  },
  () => {
    test.use({
      agentConsentWebSession: true,
      agentRemoteConfig: proactiveFeatures,
    })

    test('shows the admitted greeting and retires it after the first accepted send', async ({
      agentPanel,
    }) => {
      const proactiveHeading = agentPanel.root.getByRole('heading', {
        name: enMessages.agent.proactiveGreeting.firstOpen.title,
        exact: true,
      })

      await agentPanel.open()
      await expect(proactiveHeading).toBeVisible()
      await expect(agentPanel.composer).toHaveText(
        enMessages.agent.proactiveGreeting.firstOpen.prompt,
      )

      await agentPanel.sendButton.click()

      await expect(proactiveHeading).toHaveCount(0)
      await agentPanel.expectUserMessages([
        enMessages.agent.proactiveGreeting.firstOpen.prompt,
      ])
    })
  },
)

plainCloudTest.describe(
  'Cloud web proactive Agent greeting',
  {
    tag: ['@cloud', '@agent', '@ui'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/24482',
    },
  },
  () => {
    plainCloudTest.use({
      agentConsentWebSession: true,
      agentRemoteConfig: plainCloudFeatures,
    })

    plainCloudTest(
      'enrolls without a Desktop host bridge',
      async ({ agentPanel }) => {
        await agentPanel.open()

        await expect(
          agentPanel.root.getByRole('heading', {
            name: enMessages.agent.proactiveGreeting.firstOpen.title,
            exact: true,
          }),
        ).toBeVisible()
        await expect(agentPanel.composer).toHaveText(
          enMessages.agent.proactiveGreeting.firstOpen.prompt,
        )
      },
    )
  },
)

hiddenGreetingTest.describe(
  'Proactive Agent greeting exposure while hidden',
  {
    tag: ['@cloud', '@agent', '@ui'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25461',
    },
  },
  () => {
    hiddenGreetingTest.use({
      agentConsentWebSession: true,
      agentRemoteConfig: {
        ...proactiveFeatures,
        agent_proactive_greeting_assignment: {
          ...proactiveFeatures.agent_proactive_greeting_assignment,
          variant: 'canvas-prefill',
        },
      },
    })

    hiddenGreetingTest(
      'records exposure only once the greeting is shown, with the canvas it shows',
      async ({ comfyPage, agentPanel, page, usageStatus }) => {
        const enrollments = () =>
          page.evaluate(
            () =>
              (window as EnrollmentWindow).__proactiveGreetingEnrollments ?? [],
          )
        const workflowHeading = agentPanel.root.getByRole('heading', {
          name: enMessages.agent.proactiveGreeting.workflowOpen.title,
          exact: true,
        })

        await comfyPage.workflow.loadWorkflow('default')
        await comfyPage.expectNodeCountMinimum(1)

        await page.route(/\/api\/agent\/threads(?:\?.*)?$/, (route) =>
          route.fulfill(
            jsonRoute(
              agentThreadPage([
                agentThreadSummary('th-1', 'Duck workflow chat'),
              ]),
            ),
          ),
        )
        await page.route(
          /\/api\/agent\/threads\/th-1\/messages(?:\?.*)?$/,
          (route) => {
            if (route.request().method() !== 'GET') return route.fallback()
            return route.fulfill(
              jsonRoute(agentUserTranscript('th-1', '', 'Build a duck')),
            )
          },
        )

        await agentPanel.open()
        await expect.poll(() => usageStatus.reads).toBeGreaterThan(0)
        await agentPanel.openChatFromHistory('Duck workflow chat')
        await agentPanel.expectUserMessages(['Build a duck'])

        const usageStatusAnswered = page.waitForResponse(
          '**/api/agent/usage-status',
        )
        usageStatus.release()
        await usageStatusAnswered
        await comfyPage.nextFrame()
        await comfyPage.nextFrame()

        await expect(workflowHeading).toHaveCount(0)
        expect(await enrollments()).toEqual([])

        await agentPanel.newChatButton.click()

        await expect(workflowHeading).toBeVisible()
        await expect(agentPanel.composer).toHaveText(
          enMessages.agent.proactiveGreeting.workflowOpen.prompt,
        )
        await expect.poll(enrollments).toHaveLength(1)
        expect((await enrollments())[0]).toMatchObject({
          canvas_state: 'workflow',
        })
      },
    )
  },
)
