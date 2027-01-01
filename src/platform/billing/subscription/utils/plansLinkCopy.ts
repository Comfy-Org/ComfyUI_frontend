import { t } from '@/i18n'

export interface PlansLinkCopy {
  title: string
  body: string
  linkLabel: string
}

/** What `PlatformPlansLinkDialog` says when a checkout could not open the hosted pages by itself. */
export function blockedPlansLinkCopy(resumingCheckout: boolean): PlansLinkCopy {
  return {
    title: resumingCheckout
      ? t('subscription.plansLink.checkoutUnfinishedTitle')
      : t('subscription.plansLink.blockedTitle'),
    body: resumingCheckout
      ? t('subscription.plansLink.checkoutUnfinishedBody')
      : t('subscription.plansLink.blockedBody'),
    linkLabel: t('subscription.plansLink.openPlansPage'),
  }
}

/** What `PlatformPlansLinkDialog` says when the in-app dialog cannot take a first subscription. */
export function signupPlansLinkCopy(resumingCheckout: boolean): PlansLinkCopy {
  const copy = blockedPlansLinkCopy(resumingCheckout)
  return resumingCheckout
    ? { ...copy, body: t('subscription.plansLink.checkoutRetryBody') }
    : copy
}
