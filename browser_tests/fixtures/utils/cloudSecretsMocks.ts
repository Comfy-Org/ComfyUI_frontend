import type {
  CreateSecretRequest,
  SecretListResponse,
  SecretProvidersResponse,
  SecretResponse,
} from '@comfyorg/ingest-types'
import type { Page, Route } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

import type { SettingDialog } from '@e2e/fixtures/components/SettingDialog'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

export const SECRETS_BOOT_FEATURES = {
  user_secrets_enabled: true,
} satisfies RemoteConfig

export const SECRETS_BOOT_SETTINGS = { 'Comfy.TutorialCompleted': true }

interface SecretsBackend {
  createRequests: CreateSecretRequest[]
  store: SecretResponse[]
}

export async function mockSecretsBackend(
  page: Page,
  providerIds: string[],
): Promise<SecretsBackend> {
  const backend: SecretsBackend = { createRequests: [], store: [] }
  let idSeq = 0

  const respondList = (route: Route) =>
    route.fulfill(
      jsonRoute({ data: backend.store } satisfies SecretListResponse),
    )

  await page.route('**/api/secrets**', async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const method = request.method()

    if (!/^\/api\/secrets(\/|$)/.test(pathname)) {
      return route.fallback()
    }

    if (pathname.endsWith('/secrets/providers')) {
      return route.fulfill(
        jsonRoute({
          data: providerIds.map((id) => ({ id })),
        } satisfies SecretProvidersResponse),
      )
    }

    const itemMatch = pathname.match(/\/secrets\/([^/]+)$/)
    if (itemMatch) {
      const id = itemMatch[1]
      if (method === 'DELETE') {
        backend.store = backend.store.filter((s) => s.id !== id)
        return route.fulfill({ status: 204, body: '' })
      }
      return respondList(route)
    }

    if (method === 'POST') {
      const body = (request.postDataJSON() ?? {}) as CreateSecretRequest
      backend.createRequests.push(body)
      idSeq += 1
      const created: SecretResponse = {
        id: `00000000-0000-4000-8000-${String(idSeq).padStart(12, '0')}`,
        name: body.name,
        provider: body.provider,
        created_at: '2026-07-08T00:00:00Z',
        updated_at: '2026-07-08T00:00:00Z',
      }
      backend.store.push(created)
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      })
    }

    return respondList(route)
  })

  return backend
}

export async function openSecretsPanel(settingDialog: SettingDialog) {
  const { page } = settingDialog
  await settingDialog.open()

  const providersResolved = page.waitForResponse((r) =>
    r.url().includes('/api/secrets/providers'),
  )
  const listResolved = page.waitForResponse(
    (r) =>
      /\/api\/secrets(\?|$)/.test(r.url()) && r.request().method() === 'GET',
  )

  await settingDialog.category('Secrets').click()

  await Promise.all([providersResolved, listResolved])
  return settingDialog.root
}
