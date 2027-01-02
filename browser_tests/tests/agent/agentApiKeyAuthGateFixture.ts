import type {
  CurrentWorkspaceResponse,
  ListMembersResponse,
} from '@comfyorg/ingest-types'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'
import type { Page, Route } from '@playwright/test'

import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import type { operations } from '@/types/comfyRegistryTypes'
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

type CreateCustomerResponse =
  operations['createCustomer']['responses']['201']['content']['application/json']

type ValidationDecision = 'accept' | 'reject'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

type HeldValidation = {
  decision: Deferred<ValidationDecision>
  entered: Deferred<void>
  key: string
}

const INITIAL_API_KEY = `comfyui-${'a'.repeat(64)}`
const VALID_REPLACEMENT_API_KEY = `comfyui-${'b'.repeat(64)}`
const REVOKED_REPLACEMENT_API_KEY = `comfyui-${'c'.repeat(64)}`
export const MALFORMED_API_KEY = 'not-a-comfy-api-key'

const CUSTOMER: CreateCustomerResponse = { id: 'api-key-agent-user' }
const WORKSPACE: CurrentWorkspaceResponse = {
  id: 'ws-api-key-agent',
  name: 'API Key Agent Workspace',
  type: 'personal',
  role: 'owner',
  auth_method: 'cloud_api_key',
}

const ACCEPTED_TURN: AgentTurnAccepted = {
  message_id: '64bd4cae-6cdd-42d1-b35f-4c287e10d62b',
  thread_id: 'd4c016c4-3b8c-44cf-97de-1ae27e43e718',
  workflow_id: 'a81718a4-02ae-41e6-ae85-c33b7bb880f6',
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {
    throw new Error('Deferred value resolved before initialization')
  }
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

class AgentApiKeyAuthGateFixture {
  private activeKey = INITIAL_API_KEY
  private heldValidation: HeldValidation | undefined
  private initialValidation = deferred<void>()
  private initialValidationCompleted = false

  async install(page: Page): Promise<void> {
    await page.route('**/customers', (route) => this.validateKey(route))
    await page.route('**/api/workspaces/current', (route) =>
      this.fulfillWorkspace(route),
    )
    await page.route('**/api/workspace/members{,?*}', (route) =>
      this.fulfillMembers(route),
    )
    await page.route('**/api/agent/threads/*/messages', (route) =>
      this.fulfillMessage(route),
    )
  }

  waitUntilReady(): Promise<void> {
    return this.initialValidation.promise
  }

  async holdReplacement(page: Page, key: string): Promise<void> {
    if (this.heldValidation) throw new Error('A key validation is already held')
    const heldValidation: HeldValidation = {
      decision: deferred<ValidationDecision>(),
      entered: deferred<void>(),
      key,
    }
    this.heldValidation = heldValidation
    await page.evaluate((replacementKey) => {
      const oldValue = localStorage.getItem('comfy_api_key')
      localStorage.setItem('comfy_api_key', replacementKey)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'comfy_api_key',
          oldValue,
          newValue: replacementKey,
          storageArea: localStorage,
          url: window.location.href,
        }),
      )
    }, key)
    await heldValidation.entered.promise
  }

  acceptReplacement(): void {
    const heldValidation = this.requireHeldValidation()
    this.activeKey = heldValidation.key
    heldValidation.decision.resolve('accept')
    this.heldValidation = undefined
  }

  rejectReplacement(): void {
    const heldValidation = this.requireHeldValidation()
    heldValidation.decision.resolve('reject')
    this.heldValidation = undefined
  }

  private requireHeldValidation(): HeldValidation {
    if (!this.heldValidation) throw new Error('No key validation is held')
    return this.heldValidation
  }

  private async validateKey(route: Route): Promise<void> {
    if (route.request().method() !== 'POST') return route.fallback()
    const key = route.request().headers()['x-api-key']
    if (key === INITIAL_API_KEY) {
      await route.fulfill({ status: 201, json: CUSTOMER })
      if (!this.initialValidationCompleted) {
        this.initialValidationCompleted = true
        this.initialValidation.resolve()
      }
      return
    }
    const heldValidation = this.heldValidation
    if (!heldValidation || key !== heldValidation.key) {
      await route.fulfill({ status: 401 })
      return
    }
    heldValidation.entered.resolve()
    const decision = await heldValidation.decision.promise
    await route.fulfill(
      decision === 'accept' ? { status: 201, json: CUSTOMER } : { status: 401 },
    )
  }

  private async fulfillWorkspace(route: Route): Promise<void> {
    if (route.request().headers()['x-api-key'] !== this.activeKey) {
      await route.fulfill({ status: 401 })
      return
    }
    await route.fulfill(jsonRoute(WORKSPACE))
  }

  private async fulfillMembers(route: Route): Promise<void> {
    if (route.request().headers()['x-api-key'] !== this.activeKey) {
      await route.fulfill({ status: 401 })
      return
    }
    await route.fulfill(
      jsonRoute({
        members: [],
        pagination: { offset: 0, limit: 50, total: 0, has_more: false },
      } satisfies ListMembersResponse),
    )
  }

  private async fulfillMessage(route: Route): Promise<void> {
    if (route.request().method() !== 'POST') return route.fallback()
    if (route.request().headers()['x-api-key'] !== this.activeKey) {
      await route.fulfill({ status: 401 })
      return
    }
    await route.fulfill({ status: 202, json: ACCEPTED_TURN })
  }
}

export const agentApiKeyAuthTest = agentTest.extend<{
  apiKeyGate: AgentApiKeyAuthGateFixture
}>({
  apiKeyGate: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use(new AgentApiKeyAuthGateFixture())
  },
  initialLocalStorage: {
    comfy_api_key: INITIAL_API_KEY,
    [StorageKeys.agentOnboarded(agentStorageScope('personal', CUSTOMER.id))]:
      'true',
  },
  page: async ({ apiKeyGate, page }, use) => {
    await apiKeyGate.install(page)
    await use(page)
  },
})

export { REVOKED_REPLACEMENT_API_KEY, VALID_REPLACEMENT_API_KEY }
