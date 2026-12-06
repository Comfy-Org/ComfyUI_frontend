export type WebReturnControl = 'back' | 'close' | 'success_close' | 'host_link'

export type WebReturnBillingEvent = {
  operation: 'web_return'
  stage: 'clicked'
  outcome: 'pending'
  control: WebReturnControl
}
