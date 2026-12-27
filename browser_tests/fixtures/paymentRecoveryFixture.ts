import { cloudAppFixture } from '@e2e/fixtures/cloudAppFixture'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/cloudWorkspace'
import { RENEWAL_INVOICE } from '@e2e/fixtures/data/paymentRecovery'
import { PaymentRecoveryHelper } from '@e2e/fixtures/helpers/PaymentRecoveryHelper'
import type { PaymentRecoveryScenario } from '@e2e/fixtures/helpers/PaymentRecoveryHelper'

export const paymentRecoveryFixture = cloudAppFixture.extend<{
  scenario: PaymentRecoveryScenario
  recovery: PaymentRecoveryHelper
}>({
  scenario: [
    {
      workspace: TEAM_WORKSPACE,
      renewalInvoice: RENEWAL_INVOICE,
      paymentRecoveryFlag: true,
      billingNewUx: true,
    },
    { option: true },
  ],
  recovery: async ({ page, scenario }, use) => {
    const recovery = new PaymentRecoveryHelper(page, scenario)
    await recovery.setup()
    await use(recovery)
  },
})
