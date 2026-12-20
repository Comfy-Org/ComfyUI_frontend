import { expect } from '@playwright/test'

import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import {
  SECRETS_BOOT_FEATURES,
  SECRETS_BOOT_SETTINGS,
  mockSecretsBackend,
  openSecretsPanel,
} from '@e2e/fixtures/utils/cloudSecretsMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const RUNWAY_KEY_VALUE = 'sk-runway-do-not-echo-0xDEADBEEF'

test.describe('Cloud user secrets (API keys)', { tag: '@cloud' }, () => {
  test('an entitled account can add, list, and delete a provider key', async ({
    page,
    request,
  }) => {
    await mockCloudBoot(page, {
      features: SECRETS_BOOT_FEATURES,
      settings: SECRETS_BOOT_SETTINGS,
    })
    await bootCloud(page)
    const backend = await mockSecretsBackend(page, ['runway', 'gemini'])

    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const comfyPage = new ComfyPage(page, request)
    const settingsDialog = await openSecretsPanel(comfyPage.settingDialog)

    await expect(settingsDialog.getByText(/No secrets stored/)).toBeVisible()

    await settingsDialog.getByRole('button', { name: 'Add Secret' }).click()

    const formDialog = page
      .getByRole('dialog')
      .filter({ hasText: 'Secret Value' })
    await expect(formDialog).toBeVisible()

    await formDialog.locator('#secret-provider').click()
    await page.getByRole('option', { name: 'Gemini' }).click()
    await expect(formDialog.locator('#secret-provider')).toContainText('Gemini')
    await expect(formDialog).toBeVisible()

    await formDialog.locator('#secret-provider').click()
    await page.getByRole('option', { name: 'Runway' }).click()
    await expect(formDialog.locator('#secret-provider')).toContainText('Runway')
    await expect(formDialog).toBeVisible()

    await formDialog.locator('#secret-name').fill('My Runway Key')
    await formDialog.locator('input[type="password"]').fill(RUNWAY_KEY_VALUE)

    await formDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(formDialog).toBeHidden()

    await expect(settingsDialog.getByText('My Runway Key')).toBeVisible()
    await expect(settingsDialog.getByText(/No secrets stored/)).toBeHidden()

    expect(backend.createRequests).toHaveLength(1)
    expect(backend.createRequests[0]).toMatchObject({
      name: 'My Runway Key',
      provider: 'runway',
      secret_value: RUNWAY_KEY_VALUE,
    })
    await expect(
      page.getByText(RUNWAY_KEY_VALUE),
      'the API returns metadata only, so the plaintext value never renders as text',
    ).toHaveCount(0)
    const secretEchoedInField = await page
      .locator('input, textarea')
      .evaluateAll(
        (fields, value) =>
          fields.some(
            (field) =>
              (field as HTMLInputElement | HTMLTextAreaElement).value === value,
          ),
        RUNWAY_KEY_VALUE,
      )
    expect(
      secretEchoedInField,
      'getByText misses a value reflected into a field; checked once after the list settled, because a poll could miss a value that echoed briefly',
    ).toBe(false)

    await settingsDialog
      .getByRole('button', { name: 'Delete', exact: true })
      .click()

    const confirmDialog = page
      .getByRole('dialog')
      .filter({ hasText: 'Delete Secret' })
    await confirmDialog
      .getByRole('button', { name: 'Delete', exact: true })
      .click()

    await expect(settingsDialog.getByText('My Runway Key')).toBeHidden()
    await expect(settingsDialog.getByText(/No secrets stored/)).toBeVisible()
    expect(backend.store).toHaveLength(0)
  })

  test('the Add Secret backdrop closes only Add Secret', async ({
    page,
    request,
  }) => {
    await mockCloudBoot(page, {
      features: SECRETS_BOOT_FEATURES,
      settings: SECRETS_BOOT_SETTINGS,
    })
    await bootCloud(page)
    await mockSecretsBackend(page, ['runway'])

    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const comfyPage = new ComfyPage(page, request)
    const settingsDialog = await openSecretsPanel(comfyPage.settingDialog)
    await settingsDialog.getByRole('button', { name: 'Add Secret' }).click()

    const formDialog = page
      .getByRole('dialog')
      .filter({ hasText: 'Secret Value' })
    await expect(formDialog).toBeVisible()

    const dialogOverlays = page.getByTestId('dialog-overlay')
    await expect(dialogOverlays).toHaveCount(2)
    await dialogOverlays.last().click({ position: { x: 8, y: 8 } })

    await expect(formDialog).toBeHidden()
    await expect(settingsDialog).toBeVisible()
  })

  test('a non-entitled account never sees the gated providers', async ({
    page,
    request,
  }) => {
    await mockCloudBoot(page, {
      features: SECRETS_BOOT_FEATURES,
      settings: SECRETS_BOOT_SETTINGS,
    })
    await bootCloud(page)
    await mockSecretsBackend(page, [])

    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const comfyPage = new ComfyPage(page, request)
    const settingsDialog = await openSecretsPanel(comfyPage.settingDialog)
    await expect(settingsDialog.getByText(/No secrets stored/)).toBeVisible()

    await settingsDialog.getByRole('button', { name: 'Add Secret' }).click()
    const formDialog = page
      .getByRole('dialog')
      .filter({ hasText: 'Secret Value' })
    await expect(formDialog).toBeVisible()

    await formDialog.locator('#secret-provider').click()
    const providerListbox = page.getByRole('listbox')
    await expect(
      providerListbox,
      'the listbox must open, or the zero-option count passes vacuously',
    ).toBeVisible()
    await expect(
      providerListbox.getByRole('option'),
      'zero options, not just runway/gemini absent: the fetch-failure fallback (null availableProviders) shows the default providers',
    ).toHaveCount(0)
  })
})
