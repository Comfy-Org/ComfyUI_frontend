let openPaywall = () => {}

/** Lets a story show its own plans dialog when a component opens the paywall. */
export function setPaywallMock(open: () => void) {
  openPaywall = open
}

/** Storybook mock for `useSubscriptionPaywall`, whose dialog needs a signed-in account. */
export function useSubscriptionPaywall() {
  return { showSubscriptionDialog: () => openPaywall() }
}
