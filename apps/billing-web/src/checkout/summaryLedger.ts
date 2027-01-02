import type { SubscriptionPreview } from '@comfyorg/account-core/billing'
import { formatQuoteMoney } from '@comfyorg/account-ui/billing/checkout'

import { longDate, monthDay } from '@/checkout/longDate'

import { requiresSubscriptionTax } from './subscriptionTax'

type SummaryFamily = 'charge_now' | 'prorated_change' | 'scheduled' | 'top_up'

interface ComparedRate {
  readonly keypath: string
  readonly amount: string
  readonly listAmount: string
}

interface LedgerRow {
  readonly label: string
  readonly amount: string
  readonly comparedRate?: ComparedRate
  readonly sublines: readonly string[]
  readonly credit?: true
}

export interface DiscountRow {
  readonly label: string
  readonly amount?: string
  readonly subline?: string
}

export interface PromoChip {
  readonly code: string
  readonly removable: boolean
}

export interface SummaryLedger {
  readonly family: SummaryFamily
  readonly eyebrow: string
  readonly headline: {
    readonly amount: string
    readonly currency: string
    readonly rate?: string
    readonly icon?: 'coins'
  }
  readonly credits?: { readonly count: string; readonly qualifier: string }
  readonly items: readonly LedgerRow[]
  readonly discounts: readonly DiscountRow[]
  readonly subtotal?: string
  readonly balance?: DiscountRow
  readonly tax?: string
  readonly chips: readonly PromoChip[]
  readonly acceptsPromo: boolean
  readonly total: string
  readonly trailing: readonly string[]
}

type DiscountSlots = Pick<
  SummaryLedger,
  'discounts' | 'subtotal' | 'balance' | 'chips' | 'acceptsPromo'
>

type FamilyLedger = Omit<SummaryLedger, keyof DiscountSlots>

type Translate = (
  key: string,
  named: Record<string, unknown>,
  plural?: number,
) => string
type Duration = SubscriptionPreview['new_plan']['duration']
type Plan = SubscriptionPreview['new_plan']

export interface LedgerContext {
  readonly workspace: string | undefined
  readonly tierName: (tier: Plan['tier']) => string
  readonly t: Translate
  readonly locale: string
}

const S = 'checkout.fullPage.summary'

const BY_DURATION = {
  MONTHLY: {
    cadence: `${S}.cadence.monthly`,
    rate: `${S}.rate.monthly`,
    itemRate: `${S}.item.rateMonthly`,
    comparedRate: `${S}.item.comparedMonthly`,
    perPeriod: `${S}.credits.perMonth`,
    refillAfter: `${S}.credits.refillMonthlyAfter`,
    refillsTo: `${S}.item.refillsMonthly`,
    startsOn: `${S}.item.startsMonthly`,
  },
  ANNUAL: {
    cadence: `${S}.cadence.yearly`,
    rate: `${S}.rate.yearly`,
    itemRate: `${S}.item.rateYearly`,
    comparedRate: `${S}.item.comparedYearly`,
    perPeriod: `${S}.credits.perYear`,
    refillAfter: `${S}.credits.refillYearlyAfter`,
    refillsTo: `${S}.item.refillsYearly`,
    startsOn: `${S}.item.startsYearly`,
  },
} as const satisfies Record<Duration, Record<string, string>>

export function formatHeadlineMoney(
  cents: number,
  currency: string,
  locale: string,
): string {
  const digits = cents % 100 === 0 ? 0 : 2
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100)
}

function verbOf(quote: SubscriptionPreview) {
  if (quote.transition_type === 'new_subscription') return 'subscribe'
  return quote.transition_type === 'upgrade' ? 'upgrade' : 'switch'
}

function planLabeller({ t, tierName }: Pick<LedgerContext, 't' | 'tierName'>) {
  return (plan: Pick<Plan, 'tier' | 'duration'>, cadenceShown: boolean) =>
    cadenceShown
      ? t(`${S}.planWithCadence`, {
          tier: tierName(plan.tier),
          cadence: t(BY_DURATION[plan.duration].cadence, {}),
        })
      : t('checkout.fullPage.planName', { tier: tierName(plan.tier) })
}

function eyebrowOf(action: string, { t, workspace }: LedgerContext) {
  return workspace === undefined
    ? action
    : t(`${S}.scoped`, { action, workspace })
}

function readQuote(quote: SubscriptionPreview, context: LedgerContext) {
  const { t, tierName, locale } = context
  const currency = quote.currency ?? 'usd'
  const next = quote.new_plan
  const current = quote.current_plan
  const commitChange = next.tier === 'TEAM' && current?.tier === 'TEAM'
  const cadenceChanges =
    current !== undefined && current.duration !== next.duration
  const money = (cents: number) => formatQuoteMoney(cents, currency, locale)
  const planLabel = planLabeller(context)
  const plan = planLabel(next, cadenceChanges)
  const action = t(`${S}.verb.${verbOf(quote)}`, { plan })
  const dueCents = quote.amount_due_cents ?? quote.cost_today_cents
  const formatCount = (count: number | undefined) =>
    count === undefined
      ? undefined
      : new Intl.NumberFormat(locale).format(count)

  return {
    automaticTax: requiresSubscriptionTax(quote),
    quote,
    t,
    tierName,
    next,
    current,
    commitChange,
    cadenceChanges,
    byNew: BY_DURATION[next.duration],
    plan,
    planLabel,
    money,
    date: (iso: string) => longDate(iso, locale),
    dateInCurrentPeriod: (iso: string) => monthDay(iso, locale),
    headlineMoney: (cents: number) =>
      formatHeadlineMoney(cents, currency, locale),
    creditsToday: formatCount(quote.credits_today),
    creditsNextPeriod: formatCount(quote.credits_next_period),
    currency: currency.toUpperCase(),
    dueCents,
    itemCents: quote.subtotal_cents ?? quote.cost_today_cents,
    recurringCents: quote.renewal_amount_cents ?? quote.cost_next_period_cents,
    promotions: (quote.discounts ?? []).filter(
      (discount) => discount.kind === 'promotion',
    ),
    shared: {
      eyebrow: eyebrowOf(action, context),
      total: money(dueCents),
    },
  } as const
}

type QuoteReading = ReturnType<typeof readQuote>

function renewalLine(r: QuoteReading): string {
  const amount = r.money(r.recurringCents)
  return r.quote.renewal_at === undefined
    ? r.t(`${S}.trailing.renewsAtAmount`, { amount })
    : r.t(`${S}.trailing.renewsAt`, {
        amount,
        date: r.date(r.quote.renewal_at),
      })
}

function refillsToLine({ t, byNew, creditsNextPeriod }: QuoteReading) {
  return creditsNextPeriod === undefined
    ? []
    : [t(byNew.refillsTo, { credits: creditsNextPeriod })]
}

function moneyItems(
  r: QuoteReading,
  netCents: number,
  rows: readonly LedgerRow[],
): readonly LedgerRow[] {
  const itemized =
    r.promotions.length > 0 ||
    r.quote.balance_applied_cents !== undefined ||
    r.automaticTax
  return netCents === r.dueCents || itemized ? rows : []
}

function scheduledLedger(r: QuoteReading): FamilyLedger {
  const startsAt = r.date(r.quote.effective_at)
  const current = r.current
  return {
    ...r.shared,
    family: 'scheduled',
    headline: {
      amount: r.headlineMoney(r.recurringCents),
      currency: r.currency,
      rate: r.t(r.byNew.rate, {}),
    },
    credits:
      r.creditsNextPeriod === undefined
        ? undefined
        : {
            count: r.creditsNextPeriod,
            qualifier: r.t(r.byNew.refillAfter, { date: startsAt }),
          },
    items: [
      {
        label: r.plan,
        amount: r.t(r.byNew.itemRate, { amount: r.money(r.recurringCents) }),
        sublines: [r.t(r.byNew.startsOn, { date: startsAt })],
      },
    ],
    trailing: current === undefined ? [] : [keptPlanLine(r, current, startsAt)],
  }
}

export function namedPlan(
  context: Pick<LedgerContext, 't' | 'tierName'>,
  plan: Pick<Plan, 'tier' | 'duration'>,
  cadenceShown: boolean,
): string {
  return cadenceShown
    ? planLabeller(context)(plan, true)
    : context.tierName(plan.tier)
}

function keptPlanLine(r: QuoteReading, current: Plan, until: string): string {
  const plan = namedPlan(
    r,
    current,
    r.cadenceChanges || current.duration === 'ANNUAL',
  )
  if (!r.commitChange)
    return r.t(`${S}.trailing.keepUntil`, { plan, date: until })
  return r.t(`${S}.trailing.keepCommitmentUntil`, {
    plan,
    rate: r.t(BY_DURATION[current.duration].itemRate, {
      amount: r.money(current.seat_summary.total_cost_cents),
    }),
    date: until,
  })
}

function grantedToday(r: QuoteReading): SummaryLedger['credits'] {
  if (r.creditsToday === undefined) return undefined
  const expiresAt = r.quote.renewal_at
  return {
    count: r.creditsToday,
    qualifier:
      expiresAt === undefined
        ? r.t(`${S}.credits.addedToday`, {})
        : r.t(`${S}.credits.addedTodayExpire`, {
            date: r.dateInCurrentPeriod(expiresAt),
          }),
  }
}

function commitmentNamed(r: QuoteReading, plan: Plan): string {
  return r.t(`${S}.planAtRate`, {
    tier: r.tierName(plan.tier),
    rate: r.t(BY_DURATION[plan.duration].itemRate, {
      amount: r.headlineMoney(plan.seat_summary.total_cost_cents),
    }),
  })
}

function prorationSides(r: QuoteReading) {
  const current = r.current ?? r.next
  return r.commitChange
    ? { plan: commitmentNamed(r, r.next), current: commitmentNamed(r, current) }
    : { plan: r.plan, current: r.planLabel(current, r.cadenceChanges) }
}

function netProrationLine(r: QuoteReading): string {
  if (r.commitChange)
    return r.t(`${S}.item.remainingTimeBetween`, prorationSides(r))
  return r.t(`${S}.item.remainingTime`, {
    plan: r.tierName(r.next.tier),
    current: r.tierName(r.current?.tier ?? r.next.tier),
  })
}

function proratedItems(r: QuoteReading): LedgerRow[] {
  const remainingCents = r.quote.proration_remaining_cents
  const unusedCents = r.quote.proration_unused_cents
  if (remainingCents === undefined || unusedCents === undefined)
    return [
      {
        label: r.t(`${S}.item.prorated`, { plan: r.plan }),
        amount: r.money(r.itemCents),
        sublines: [netProrationLine(r), ...refillsToLine(r)],
      },
    ]
  const sides = prorationSides(r)
  return [
    {
      label: r.t(`${S}.item.remainingTimeOn`, { plan: sides.plan }),
      amount: r.money(remainingCents),
      sublines: refillsToLine(r),
    },
    {
      label: r.t(`${S}.item.unusedTimeOn`, { plan: sides.current }),
      amount: deduction(r, unusedCents),
      sublines: [],
      credit: true,
    },
  ]
}

function proratedLedger(r: QuoteReading): FamilyLedger {
  return {
    ...r.shared,
    family: 'prorated_change',
    headline: { amount: r.headlineMoney(r.dueCents), currency: r.currency },
    credits: grantedToday(r),
    items: moneyItems(r, r.itemCents, proratedItems(r)),
    trailing: [
      r.t(`${S}.trailing.creditsKept`, {}),
      renewalLine(r),
      ...zeroDueLine(r),
    ],
  }
}

function chargeNowCredits(r: QuoteReading): SummaryLedger['credits'] {
  if (!grantIsAllowance(r)) return grantedToday(r)
  if (r.creditsToday === undefined) return undefined
  return {
    count: r.creditsToday,
    qualifier: r.t(
      r.cadenceChanges ? `${S}.credits.bare` : r.byNew.perPeriod,
      {},
    ),
  }
}

function grantIsAllowance({ quote }: QuoteReading): boolean {
  return (
    quote.credits_today !== undefined &&
    quote.credits_today === quote.credits_next_period
  )
}

function chargeNowTrailing(r: QuoteReading): string[] {
  const { current } = r
  const overlapUntil =
    r.cadenceChanges && current?.duration === 'MONTHLY'
      ? current.period_end
      : undefined
  return [
    renewalLine(r),
    ...(overlapUntil === undefined
      ? []
      : [
          r.t(`${S}.trailing.creditsOverlap`, {
            date: r.date(overlapUntil),
          }),
        ]),
    ...zeroDueLine(r),
  ]
}

function zeroDueLine(r: QuoteReading): string[] {
  if (r.dueCents !== 0) return []
  const amount = r.money(r.recurringCents)
  const renewsAt = r.quote.renewal_at
  return [
    renewsAt === undefined
      ? r.t(`${S}.trailing.zeroDueUndated`, { amount })
      : r.t(`${S}.trailing.zeroDue`, { amount, date: r.date(renewsAt) }),
  ]
}

type RateLine =
  | { readonly comparedRate: ComparedRate }
  | { readonly subline: string }

function rateLineOf(r: QuoteReading): RateLine {
  const monthlyCents = r.next.monthly_price_cents
  if (r.next.duration === 'ANNUAL' && monthlyCents !== undefined) {
    const amount = r.headlineMoney(monthlyCents)
    const listCents = r.next.monthly_list_price_cents
    return listCents === undefined
      ? { subline: r.t(`${S}.item.billedYearlyMonthly`, { amount }) }
      : {
          comparedRate: {
            keypath: `${S}.item.comparedYearlyMonthly`,
            amount,
            listAmount: r.headlineMoney(listCents),
          },
        }
  }
  const listCents = r.next.list_price_cents
  return listCents === undefined
    ? { subline: cadenceLineOf(r) }
    : {
        comparedRate: {
          keypath: r.byNew.comparedRate,
          amount: r.headlineMoney(r.next.price_cents),
          listAmount: r.headlineMoney(listCents),
        },
      }
}

function cadenceLineOf(r: QuoteReading): string {
  return r.next.duration === 'MONTHLY'
    ? r.t(`${S}.item.billedMonthly`, {
        amount: r.headlineMoney(r.next.seat_summary.total_cost_cents),
      })
    : r.t(`${S}.item.billedYearly`, {})
}

function chargeNowLedger(r: QuoteReading): FamilyLedger {
  const rateLine = rateLineOf(r)
  const refills =
    r.cadenceChanges || !grantIsAllowance(r) ? refillsToLine(r) : []
  return {
    ...r.shared,
    family: 'charge_now',
    headline: { amount: r.headlineMoney(r.dueCents), currency: r.currency },
    credits: chargeNowCredits(r),
    items: moneyItems(r, r.itemCents, [
      {
        label: r.plan,
        amount: r.money(r.itemCents),
        ...('comparedRate' in rateLine
          ? { comparedRate: rateLine.comparedRate, sublines: refills }
          : { sublines: [rateLine.subline, ...refills] }),
      },
    ]),
    trailing: chargeNowTrailing(r),
  }
}

export function buildSummaryLedger(
  quote: SubscriptionPreview,
  context: LedgerContext,
  taxQuoteReady = true,
): SummaryLedger {
  const reading = readQuote(quote, context)
  const ledger = familyLedger(reading)
  const discounts = discountSlots(reading, ledger.items.length)
  if (!reading.automaticTax) return { ...ledger, ...discounts }
  const summary = {
    ...ledger,
    ...discounts,
    headline: {
      amount: reading.headlineMoney(reading.next.seat_summary.total_cost_cents),
      currency: reading.currency,
      rate: reading.t(reading.byNew.rate, {}),
    },
  }
  if (taxQuoteReady && quote.tax_cents !== undefined)
    return { ...summary, tax: reading.money(quote.tax_cents) }

  const pending = context.t(`${S}.taxPending`, {})
  const { balance: _balance, ...pendingSummary } = summary
  return {
    ...pendingSummary,
    tax: pending,
    total: pending,
    trailing: [],
  }
}

function familyLedger(r: QuoteReading): FamilyLedger {
  if (!r.quote.is_immediate) return scheduledLedger(r)
  if (
    r.quote.transition_type === 'upgrade' &&
    r.quote.proration_at !== undefined
  )
    return proratedLedger(r)
  return chargeNowLedger(r)
}

export type PlanPurchase = 'subscribe' | 'upgrade' | 'change'

export function planPurchaseOf(quote: SubscriptionPreview): PlanPurchase {
  if (quote.transition_type === 'new_subscription') return 'subscribe'
  return quote.is_immediate && quote.transition_type === 'upgrade'
    ? 'upgrade'
    : 'change'
}

export function acceptsPromoCode(quote: SubscriptionPreview): boolean {
  return quote.is_immediate
}

type Discount = NonNullable<SubscriptionPreview['discounts']>[number]

export interface DeductionFormat {
  readonly t: Translate
  readonly money: (cents: number) => string
}

const deduction = (format: DeductionFormat, cents: number) =>
  format.t(`${S}.discount.amount`, { amount: format.money(cents) })

type DiscountTerm = NonNullable<Discount['term']>

const TERM_LINE = {
  this_payment: (t) => t(`${S}.discount.thisPaymentOnly`, {}),
  first_month: (t) => t(`${S}.discount.firstMonth`, {}),
  first_year: (t) => t(`${S}.discount.firstYear`, {}),
  months: (t, months) =>
    months === undefined
      ? undefined
      : t(`${S}.discount.forMonths`, { count: months }, months),
  ongoing: () => undefined,
} satisfies Record<
  DiscountTerm,
  (t: Translate, months: number | undefined) => string | undefined
>

export function discountRow(
  format: DeductionFormat,
  discount: Pick<Discount, 'name' | 'term' | 'duration_in_months'>,
  amountCents: number | undefined,
): DiscountRow {
  const subline =
    discount.term === undefined
      ? undefined
      : TERM_LINE[discount.term](format.t, discount.duration_in_months)
  return {
    label: discount.name ?? format.t(`${S}.discount.fallbackLabel`, {}),
    ...(amountCents === undefined
      ? {}
      : { amount: deduction(format, amountCents) }),
    ...(subline === undefined ? {} : { subline }),
  }
}

export function balanceRow(
  format: DeductionFormat,
  cents: number,
): DiscountRow {
  return {
    label: format.t(`${S}.balance.label`, {}),
    amount: deduction(format, cents),
    subline: format.t(`${S}.balance.subline`, {}),
  }
}

function subtotalOf(
  r: QuoteReading,
  moneyRows: number,
  discountRows: number,
): string | undefined {
  const cents = r.quote.subtotal_cents
  if (cents === undefined || moneyRows < 2 || discountRows === 0)
    return undefined
  return r.money(cents)
}

function discountSlots(r: QuoteReading, moneyRows: number): DiscountSlots {
  const enteredCode = r.quote.promotion_code?.toUpperCase()
  const held = r.promotions.filter(
    (discount) => discount.code.toUpperCase() !== enteredCode,
  )
  const discounts = r.automaticTax ? (r.quote.discounts ?? []) : r.promotions
  const subtotal =
    r.automaticTax && r.quote.subtotal_cents !== undefined
      ? r.money(r.quote.subtotal_cents)
      : subtotalOf(r, moneyRows, discounts.length)
  const format = { t: r.t, money: r.money }
  const balanceCents = r.quote.balance_applied_cents
  const balance =
    balanceCents === undefined ? undefined : balanceRow(format, balanceCents)
  return {
    discounts: discounts.map((discount) =>
      discountRow(
        format,
        discount.kind === 'plan' && !discount.name
          ? { ...discount, name: r.t('checkout.preview.discount.plan', {}) }
          : discount,
        discount.amount_off_cents,
      ),
    ),
    ...(subtotal === undefined ? {} : { subtotal }),
    ...(balance === undefined ? {} : { balance }),
    chips: [
      ...held.map(({ code }) => ({ code, removable: false })),
      ...(r.quote.promotion_code === undefined
        ? []
        : [{ code: r.quote.promotion_code, removable: true }]),
    ],
    acceptsPromo: acceptsPromoCode(r.quote),
  }
}
