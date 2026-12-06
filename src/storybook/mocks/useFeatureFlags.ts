export function useFeatureFlags() {
  return {
    flags: {
      billingControlEnabled: true,
      hostedBillingDestination: 'stripe',
      hostedBillingWebEnabled: false,
      oauthConsentSwitchAccountEnabled: true,
      v1PaymentRecovery: true,
      projectsEnabled: false
    }
  }
}
