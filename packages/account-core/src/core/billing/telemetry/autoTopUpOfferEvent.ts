export type AutoTopUpOfferBillingEvent = {
  operation: 'auto_top_up_offer'
  stage: 'viewed' | 'declined'
  outcome: 'pending'
}
