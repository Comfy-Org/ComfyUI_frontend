import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import {
  noCapabilityRecombination,
  noServerFactLiterals,
  noStrayServerFactConstructor,
} from './serverFacts'

RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
})

ruleTester.run('no-capability-recombination', noCapabilityRecombination, {
  valid: [
    {
      name: 'a capability rendered alone',
      code: `
const { canTopUp } = useBillingCapabilities()
const showTopUp = computed(() => canTopUp.value)
`,
    },
    {
      name: 'a capability defaulted with a literal',
      code: `const canCancel = computed(() => capabilities.value?.can_cancel ?? false)`,
    },
    {
      name: 'a recombination wrapped in pendingServerFact',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const canInvite = computed(() =>
  pendingServerFact('BE-1', canInviteMembers.value || isPlanEnded.value)
)
`,
    },
    {
      name: 'a pendingServerFact result combined later',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const canInvite = pendingServerFact('BE-1', canInviteMembers.value && isOwner)
const showInvite = canInvite || isLoading.value
`,
    },
    {
      name: 'a can-prefixed local that is not a capability',
      code: `
const canClose = computed(() => open.value && dirty.value)
const ready = canClose.value || isLoading.value
`,
    },
    {
      name: 'client-only flags combined with each other',
      code: `
const a = isCloud && isNightly
const b = isLoading.value || isReady.value
`,
    },
    {
      name: 'a capability narrowed by a negated loading flag',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const enabled = canInviteMembers.value && !isLoading.value
`,
    },
    {
      name: 'a disabled state from a negated capability or an in-flight submit',
      code: `
const { canTopUp } = useBillingCapabilities()
const disabled = !canTopUp.value || isSubmitting.value
`,
    },
    {
      name: 'a capability narrowed by several local flags',
      code: `
const { canTopUp } = useBillingCapabilities()
const enabled = isValid.value && canTopUp.value && !inFlight
const disabled = !(canTopUp.value && !saving.value) || isDirty.value
const locked = isSaving.value || !isValid.value || !canTopUp.value
`,
    },
    {
      name: 'a property that merely shares a capability name',
      code: `
const { canTopUp } = useBillingCapabilities()
const enabled = options.canTopUp || fallback
`,
    },
    {
      name: 'a capability defaulted while loading',
      code: `
const { canTopUp } = useBillingCapabilities()
const enabled = isLoading.value ? false : canTopUp.value
`,
    },
    {
      name: 'a capability defaulted by negated or positive local state',
      code: `
const { canTopUp } = useBillingCapabilities()
const a = !isSubmitting.value ? canTopUp.value : false
const b = isValid.value ? canTopUp.value : undefined
const c = isLoading.value ? null : canTopUp.value && !isSaving.value
`,
    },
    {
      name: 'a disabled state forced while submitting',
      code: `
const { canTopUp } = useBillingCapabilities()
const disabled = isSubmitting.value ? true : !canTopUp.value
`,
    },
    {
      name: 'a capability narrowed by an in-flight operation, form or read state',
      code: `
const { canTopUp } = useBillingCapabilities()
const a = topupOperation.value && canTopUp.value
const b = !operation || !canTopUp.value
const c = paymentLocked.value || !isValidAmount.value || !canTopUp.value
const d = canTopUp.value && hasResolvedCapabilities.value && isReady.value
const e = snapshotAuthoritative.value ? canTopUp.value : false
const f = canTopUp.value && !isHiddenOnSection.value
`,
    },
    {
      name: 'a can-named local that renames or computes another field',
      code: `
const canManage = computed(() => permissions.value.canManageSubscription)
const canClose = computed(() => toValue(dialog.value.canClose) && isDirty.value)
const canEdit = computed(() => format(state.value.canEdit))
const a = canManage.value && hasSeats.value
const b = canClose.value || hasSeats.value
const c = canEdit.value && hasSeats.value
`,
    },
    {
      name: 'a capability narrowed by a load-error flag',
      code: `
const { canViewInvites } = useBillingCapabilities()
const failed = reactive({ members: false, invites: false })
const a = canViewInvites.value && failed.invites
const b = !canViewInvites.value || failed.members
`,
    },
    {
      name: 'a step, layout or presentation seeded once from a capability',
      code: `
const { canTopUp } = useBillingCapabilities()
const step = ref(canTopUp.value ? 'verifying' : 'amount')
const uiConfig = computed(() => ({ showSearch: canTopUp.value, cols: 'grid' }))
const presentation = computed(() => {
  if (!ready.value) return DEFAULT_PRESENTATION
  return resolvePresentation({ canTopUp: canTopUp.value })
})
const view = () => (canTopUp.value ? { muted: false } : { muted: true })
const a = step.value === 'verifying' && hasSeats.value
const b = uiConfig.value.showSearch && hasSeats.value
const c = isTeam.value ? toReason(presentation.value) : 'unknown'
const d = isTeam.value ? view() : null
`,
    },
    {
      name: 'a capability defaulted while its source is absent',
      code: `
const a = capabilities.value ? capabilities.value.can_top_up : false
const b = !capabilities.value ? false : capabilities.value.can_top_up
const c = capabilities.value?.can_top_up ?? false
`,
    },
    {
      name: 'capability members of a facts parameter combined inside pendingServerFact',
      code: `
function deriveSection(facts: SectionFacts) {
  return pendingServerFact('BE-1', facts.canManageAutoTopUp && facts.canTopUp)
}
`,
    },
    {
      name: 'one capability member of a facts parameter narrowed by local and non-capability fields',
      code: `
function deriveSection(facts: SectionFacts) {
  const a = facts.canTopUp && !facts.isLoading
  const b = facts.autoTopUpEnabled && facts.hasSeats
}
`,
    },
    {
      name: 'known scope limit: a fact capability gated by a capability-named member of an unnamed object',
      code: `
function deriveSection(facts: SectionFacts) {
  return facts.canTopUp && options.canTopUp
}
`,
    },
    {
      name: 'a served refusal rendered next to its capability',
      code: `
function describe(facts: AddCreditsFacts) {
  const a = !facts.canTopUp && facts.canTopUpRefusal
  const b = facts.canTopUpRefusal ?? facts.canTopUpReason
  const c = facts.canChangeSeats || facts.canChangeSeatsDenial
  const d = !facts.canTopUp && facts.canTopUpRefusal && !isLoading
  const e = !this.facts.canTopUp && this.facts.canTopUpRefusal
}
`,
    },
    {
      name: 'detail fields of a tracked capability source rendered together',
      code: `
const capabilities = useBillingCapabilities()
const detail = capabilities.canTopUpRefusal.value ?? capabilities.canTopUpReason.value
const refusal = !capabilities.canTopUp.value && capabilities.canTopUpRefusal.value
`,
    },
    {
      name: 'capability-named members of an object nested inside a facts object',
      code: `
function deriveSection(facts: SectionFacts) {
  return facts.dialog.canClose && facts.dialog.canOpen
}
`,
    },
    {
      name: 'capability-named members of a local options object combined',
      code: `
function close(options: DialogOptions) {
  return options.canTopUp && options.canClose
}
`,
    },
  ],
  invalid: [
    {
      name: 'two capability members of a facts parameter combined',
      code: `
function deriveSection(facts: SectionFacts) {
  if (facts.canManageAutoTopUp && facts.canTopUp) return 'card'
  return !facts.value.canTopUp || !facts.value.canManageAutoTopUp
}
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '||' } },
      ],
    },
    {
      name: 'two capability members of a facts object held under another object',
      code: `
function deriveSection(props: Props, section: Section) {
  if (props.facts.canManageAutoTopUp && props.facts.canTopUp) return 'card'
  if (section.billingFacts.canTopUp || section.billingFacts.canChangeSeats) return 'seats'
  return this.facts.canTopUp && this.facts.canChangeSeats
}
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '||' } },
        { messageId: 'combined', data: { operator: '&&' } },
      ],
    },
    {
      name: 'capability members of two different fact objects combined',
      code: `
function deriveSection(billingFacts: BillingFacts, seatFacts: SeatFacts) {
  if (billingFacts.canTopUp && seatFacts.canChangeSeats) return 'card'
  return facts.canTopUp || capabilities.canManageBilling
}
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '||' } },
      ],
    },
    {
      name: 'capability refs of an untracked capabilities object combined',
      code: `
function deriveSection(capabilities: BillingCapabilities) {
  return capabilities.canTopUp.value && !capabilities.canManageAutoTopUp.value
}
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a capability combined with other state beside its served refusal',
      code: `
const capabilities = useBillingCapabilities()
const a = !capabilities.canTopUp.value && capabilities.canTopUpRefusal.value && isCloud
const b = capabilities.canTopUp.value && options.canTopUpReason
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '&&' } },
      ],
    },
    {
      name: 'a capability gated by a served detail of another capability or holder',
      code: `
const capabilities = useBillingCapabilities()
const a = capabilities.canTopUp.value && !billingFacts.canManageBillingReason
const b = !capabilities.canTopUp.value && billingFacts.canTopUpRefusal
const c = capabilities.canTopUp.value && capabilities.canManageBillingRefusal.value
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '&&' } },
      ],
    },
    {
      name: 'a capability gated by its own served refusal as a boolean',
      code: `
const capabilities = useBillingCapabilities()
const a = capabilities.canTopUp.value || !capabilities.canTopUpRefusal.value
`,
      errors: [{ messageId: 'combined', data: { operator: '||' } }],
    },
    {
      name: 'a fact-object capability gated by a served detail of another capability or holder',
      code: `
function f(billingFacts: BillingFacts, seatFacts: SeatFacts) {
  return !billingFacts.canTopUp && seatFacts.canTopUpRefusal
}
function g(facts: SectionFacts) {
  const a = facts.canTopUp && !facts.canManageBillingReason
  const b = facts.canTopUp && !facts.canTopUpRefusal
}
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '&&' } },
      ],
    },
    {
      name: '#15675 capability chosen by isCloud with a role fallback',
      code: `
const { canChangeSeats } = useBillingCapabilities()
const canManage = computed(() =>
  isCloud ? canChangeSeats.value : workspaceRole.value === 'owner'
)
`,
      errors: [{ messageId: 'chosen' }],
    },
    {
      name: '#18662 capability or-ed with plan state and a permission',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const canInvite = computed(
  () =>
    canInviteMembers.value ||
    (isPlanEnded.value && permissions.value.canManageSubscription)
)
`,
      errors: [{ messageId: 'combined', data: { operator: '||' } }],
    },
    {
      name: '#16967 capability object member chosen by isCloud',
      code: `
const capabilities = useBillingCapabilities()
const canChangeSeats = computed(() =>
  isCloud
    ? capabilities.canChangeSeats.value
    : permissions.value.canManageSubscription
)
`,
      errors: [{ messageId: 'chosen' }],
    },
    {
      name: '#16967 proxy choice between two capabilities by plan tier',
      code: `
const { canChangeSeats, canSubscribeSelfServe } = useBillingCapabilities()
function canAct(tier) {
  return hasActivePaidPlan(tier)
    ? canChangeSeats.value
    : canSubscribeSelfServe.value
}
`,
      errors: [{ messageId: 'chosen' }],
    },
    {
      name: 'a raw capability field defaulted to a role check',
      code: `const canTopUp = capabilities.value?.can_top_up ?? workspaceStore.activeWorkspace?.role === 'owner'`,
      errors: [{ messageId: 'combined', data: { operator: '??' } }],
    },
    {
      name: 'two capabilities or-ed together',
      code: `
const { canTopUp, canSubscribeSelfServe } = useBillingCapabilities()
const showBuy = canTopUp.value || canSubscribeSelfServe.value
`,
      errors: [{ messageId: 'combined', data: { operator: '||' } }],
    },
    {
      name: 'a capability narrowed by a server-derived seat fact',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const enabled = canInviteMembers.value && hasMemberSeats.value
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a loading flag that grants a capability through ||',
      code: `
const { canTopUp } = useBillingCapabilities()
const enabled = canTopUp.value || isLoading.value
`,
      errors: [{ messageId: 'combined', data: { operator: '||' } }],
    },
    {
      name: 'a local flag that grants when the capability is false',
      code: `
const { canTopUp } = useBillingCapabilities()
const enabled = !canTopUp.value && isOpen.value
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a narrowed capability or-ed with a local flag',
      code: `
const { canTopUp } = useBillingCapabilities()
const enabled = (canTopUp.value && !isLoading.value) || isSaving.value
`,
      errors: [{ messageId: 'combined', data: { operator: '||' } }],
    },
    {
      name: 'in-flight or read state that grants a capability',
      code: `
const { canTopUp } = useBillingCapabilities()
const a = canTopUp.value || topupOperation.value
const b = !canTopUp.value && hasResolvedCapabilities.value
const c = paymentLocked.value ? true : canTopUp.value
`,
      errors: [
        { messageId: 'combined', data: { operator: '||' } },
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'chosen' },
      ],
    },
    {
      name: 'a load-error flag that grants a capability',
      code: `
const { canViewInvites } = useBillingCapabilities()
const a = canViewInvites.value || failed.invites
const b = failed.members || (canViewInvites.value && failed.invites)
const c = canViewInvites.value && other.invites
`,
      errors: [
        { messageId: 'combined', data: { operator: '||' } },
        { messageId: 'combined', data: { operator: '||' } },
        { messageId: 'combined', data: { operator: '&&' } },
      ],
    },
    {
      name: 'server-derived plan and subscription flags next to a capability',
      code: `
const { canTopUp } = useBillingCapabilities()
const a = canTopUp.value && !isPlanEnded.value
const b = canTopUp.value && isTeamPlan.value
const c = !canTopUp.value || !isSubscribed.value
`,
      errors: [
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '&&' } },
        { messageId: 'combined', data: { operator: '||' } },
      ],
    },
    {
      name: 'an alias of a capability combined later',
      code: `
const { canTopUp } = useBillingCapabilities()
const topUpAllowed = computed(() => canTopUp.value)
const showTopUp = topUpAllowed.value && isPersonal.value
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a boolean gate returned from a block-bodied computed, combined later',
      code: `
const { canTopUp } = useBillingCapabilities()
const permitted = computed(() => {
  if (!snapshotAuthoritative.value) return true
  return canTopUp.value
})
const show = permitted.value && hasSeats.value
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a can-prefixed field of a permissions object built from a capability',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const permissions = computed(() => ({
  ...base.value,
  canInvite: canInviteMembers.value
}))
const show = permissions.value.canInvite && hasSeats.value
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a can-named fact re-exposed under its own name, then composed',
      code: `
const canAccessFeatures = computed(() =>
  toValue(activeContext.value.canAccessFeatures)
)
const canRun = computed(
  () => canAccessFeatures.value && (!isFreeTier.value || quotaPermitted.value)
)
`,
      errors: [{ messageId: 'combined', data: { operator: '&&' } }],
    },
    {
      name: 'a capability defaulted by server-derived plan state',
      code: `
const { canInviteMembers } = useBillingCapabilities()
const enabled = isPlanEnded.value ? false : canInviteMembers.value
`,
      errors: [{ messageId: 'chosen' }],
    },
    {
      name: 'a local flag that grants through a ternary',
      code: `
const { canTopUp } = useBillingCapabilities()
const a = isLoading.value ? true : canTopUp.value
const b = isSubmitting.value ? false : !canTopUp.value
`,
      errors: [{ messageId: 'chosen' }, { messageId: 'chosen' }],
    },
    {
      name: 'a capability chosen by another capability',
      code: `
const { canTopUp, canSubscribeSelfServe } = useBillingCapabilities()
const a = canTopUp.value ? canSubscribeSelfServe.value : false
const b = capabilities.value.can_a ? capabilities.value.can_b : false
`,
      errors: [{ messageId: 'chosen' }, { messageId: 'chosen' }],
    },
    {
      name: 'a presence check of a different object or inverted polarity',
      code: `
const a = other.value ? capabilities.value.can_top_up : false
const b = capabilities.value ? false : capabilities.value.can_top_up
`,
      errors: [{ messageId: 'chosen' }, { messageId: 'chosen' }],
    },
  ],
})

ruleTester.run('no-server-fact-literals', noServerFactLiterals, {
  valid: [
    {
      name: 'local result, chat and channel literals',
      code: `
const ok = result.status === 'ok'
const fromUser = msg.role === 'user'
const other = ch.role !== 'selection'
const speaker = messageRole === 'assistant'
const roleful = parole === 'owner'
`,
    },
    {
      name: 'a role comparison wrapped in pendingServerFact',
      code: `const isOwner = pendingServerFact('BE-1', role.value === 'owner')`,
    },
    {
      name: 'a runtime type guard that validates a payload shape',
      code: `
function isWorkspace(value: Partial<Workspace>): value is Workspace {
  return value.role === 'owner' || value.role === 'member'
}
const isTeamPayload = (value: Payload): value is TeamPayload =>
  value.tier === 'TEAM'
`,
    },
    {
      name: 'a role or tier that only picks translated copy',
      code: `
const badge = role === 'owner' ? t('roleOwner') : t('roleMember')
function roleLabel(role) {
  if (role === 'owner') return t('roleOwner')
  if (role === 'member') {
    return i18n.global.t('roleMember')
  }
  return ''
}
function tierName(tier) {
  if (tier === 'TEAM') return t('teamPlanName')
  else return t('tierName', { tier })
}
`,
    },
    {
      name: 'a role compared inside a sort comparator',
      code: `
const sorted = [...members].sort((a, b) => (a.role === 'owner' ? -1 : 1))
const byDate = list.toSorted(function (a, b) {
  const dateA = a.role === 'owner' ? a.created_at : a.joined_at
  return dateA.localeCompare(b.created_at)
})
`,
    },
    {
      name: 'a billing status read as received to pick a value',
      code: `
const amount = computed(() => {
  if (billingStatus.value === 'paused') return null
  return invoice.value
})
function bannerKind(inputs) {
  if (inputs.billingStatus === 'paused') return 'paused'
  if (inputs.billingStatus === 'payment_failed') return 'paymentFailed'
  return null
}
const status = billingStatus.value === 'payment_failed' ? 'payment_failed' : 'paused'
const kind =
  status.billing_status === 'paused' || status.billing_status === 'payment_failed'
    ? 'recover'
    : 'none'
`,
    },
    {
      name: 'a role the user is choosing in a form',
      code: `
const isPromotion = targetRole === 'owner'
const a = selectedRole.value === 'member'
const b = newRole === 'owner' || nextRole === 'member'
`,
    },
    {
      name: 'a lowercase client catalog tier key',
      code: `
const isTeam = context.tier === 'team'
const isFixed = tier === 'free' || tier === 'founder'
`,
    },
    {
      name: 'a browser or library error message outside the error catalog',
      filename: 'src/services/audioService.ts',
      code: `
const known = err instanceof Error && err.message.includes('already registered')
const vue = messages.some((message) => message.includes('is not a function'))
`,
    },
    {
      name: 'includes on a list of messages',
      code: `const seen = messageIds.includes(id)`,
    },
  ],
  invalid: [
    {
      name: 'a session role compared with a role value',
      code: `const isPaid = session.value?.role !== 'member'`,
      errors: [
        { messageId: 'compared', data: { field: 'role', literal: 'member' } },
      ],
    },
    {
      name: 'a role literal on the left side',
      code: `const isOwner = 'owner' === workspace.role`,
      errors: [
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
      ],
    },
    {
      name: 'a role field ending in Role compared or defaulted',
      code: `
const canManage = workspaceRole.value === 'owner'
const isMember = 'member' === store.memberRole
const effective = workspaceRole.value ?? 'owner'
`,
      errors: [
        {
          messageId: 'compared',
          data: { field: 'workspaceRole', literal: 'owner' },
        },
        {
          messageId: 'compared',
          data: { field: 'memberRole', literal: 'member' },
        },
        { messageId: 'roleFallback', data: { literal: 'owner' } },
      ],
    },
    {
      name: 'a subscription tier compared with a literal',
      code: `const isEnterprise = subscription.value?.tier === 'ENTERPRISE'`,
      errors: [
        {
          messageId: 'compared',
          data: { field: 'tier', literal: 'ENTERPRISE' },
        },
      ],
    },
    {
      name: 'a boolean helper, or a callback nested in a type guard',
      code: `
function isOwner(workspace: Workspace): boolean {
  return workspace.role === 'owner'
}
function isTeam(value: Payload): value is TeamPayload {
  return value.members.some((member) => member.role === 'owner')
}
`,
      errors: [
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
      ],
    },
    {
      name: 'a role that picks a gate, an action or mixed output',
      code: `
const a = role === 'owner' ? t('manage') : null
function action(role) {
  if (role === 'owner') {
    track('owner')
    return t('manage')
  }
}
function gate(role) {
  if (role === 'owner') return t('manage')
  else return canManage.value
}
const b = members.filter((m) => m.role === 'owner')
const c = sortKey(members, (m) => m.role === 'owner')
`,
      errors: [
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
        { messageId: 'compared', data: { field: 'role', literal: 'owner' } },
      ],
    },
    {
      name: 'every server tier compared with a literal',
      code: `
const a = tier === 'FREE'
const b = tier === 'STANDARD'
const c = tier === 'CREATOR'
const d = tier === 'PRO'
const e = tier === 'FOUNDERS_EDITION'
const f = tier === 'TEAM'
`,
      errors: [
        { messageId: 'compared', data: { field: 'tier', literal: 'FREE' } },
        { messageId: 'compared', data: { field: 'tier', literal: 'STANDARD' } },
        { messageId: 'compared', data: { field: 'tier', literal: 'CREATOR' } },
        { messageId: 'compared', data: { field: 'tier', literal: 'PRO' } },
        {
          messageId: 'compared',
          data: { field: 'tier', literal: 'FOUNDERS_EDITION' },
        },
        { messageId: 'compared', data: { field: 'tier', literal: 'TEAM' } },
      ],
    },
    {
      name: 'a subscription status compared with a literal',
      code: `const ended = subscriptionStatus.value === 'ended'`,
      errors: [
        {
          messageId: 'compared',
          data: { field: 'subscriptionStatus', literal: 'ended' },
        },
      ],
    },
    {
      name: 'a billing status combined with another fact, flag or gate step',
      code: `
const lock = billingStatus.value === 'paused' && isOwner.value ? 'owner' : null
const recover =
  billingStatus.value === 'payment_failed' || (flag && billingStatus.value === 'paused')
    ? 'recover'
    : null
const mixed = billingStatus.value === 'paused' || subscriptionStatus.value === 'ended' ? 'a' : 'b'
const exhausted = computed(() => {
  if (billingStatus.value === 'paused') return false
  return !hasFunds.value
})
const ended = subscriptionStatus.value === 'ended' ? true : isCancelled.value
`,
      errors: [
        {
          messageId: 'compared',
          data: { field: 'billingStatus', literal: 'paused' },
        },
        {
          messageId: 'compared',
          data: { field: 'billingStatus', literal: 'payment_failed' },
        },
        {
          messageId: 'compared',
          data: { field: 'billingStatus', literal: 'paused' },
        },
        {
          messageId: 'compared',
          data: { field: 'billingStatus', literal: 'paused' },
        },
        {
          messageId: 'compared',
          data: { field: 'subscriptionStatus', literal: 'ended' },
        },
        {
          messageId: 'compared',
          data: { field: 'billingStatus', literal: 'paused' },
        },
        {
          messageId: 'compared',
          data: { field: 'subscriptionStatus', literal: 'ended' },
        },
      ],
    },
    {
      name: 'a missing role defaulted to owner',
      code: `const effectiveRole = role ?? 'owner'`,
      errors: [{ messageId: 'roleFallback', data: { literal: 'owner' } }],
    },
    {
      name: 'a server error message matched as text',
      filename:
        'src/platform/workflowErrors/errorCatalog/runtimeErrorMatcher.ts',
      code: `
const oom = error.message.includes('CUDA')
const blocked = (message: string) => message.includes('content policy')
`,
      errors: [{ messageId: 'messageMatch' }, { messageId: 'messageMatch' }],
    },
  ],
})

const constructorImport = `import { receiveServerFact } from '@/platform/serverFacts/serverFact'`

ruleTester.run(
  'no-stray-server-fact-constructor',
  noStrayServerFactConstructor,
  {
    valid: [
      {
        name: 'the capability read decoding the API response',
        filename: 'src/platform/billing/composables/useBillingCapabilities.ts',
        code: constructorImport,
      },
      {
        name: 'a unit test building a fact double',
        filename: 'src/platform/workspace/composables/useMembersPanel.test.ts',
        code: constructorImport,
      },
      {
        name: 'a vitest manual mock',
        filename:
          'src/platform/billing/composables/__mocks__/useBillingCapabilities.ts',
        code: constructorImport,
      },
      {
        name: 'a storybook mock',
        filename: 'src/storybook/mocks/useBillingCapabilities.ts',
        code: constructorImport,
      },
      {
        name: 'a gate reading facts without minting one',
        filename: 'src/platform/workspace/composables/useMembersPanel.ts',
        code: `import { narrowServerFact } from '@/platform/serverFacts/serverFact'`,
      },
    ],
    invalid: [
      {
        name: 'a gate minting its own fact',
        filename: 'src/platform/workspace/composables/useMembersPanel.ts',
        code: constructorImport,
        errors: [{ messageId: 'stray' }],
      },
      {
        name: 'a namespace import whose member mints a fact',
        filename: 'src/platform/workspace/composables/useMembersPanel.ts',
        code: `
import * as facts from '@/platform/serverFacts/serverFact'
const canInvite = facts.receiveServerFact('can_invite_members', true)
const canManage = facts['receiveServerFact']('can_manage_members', true)
`,
        errors: [{ messageId: 'stray' }, { messageId: 'stray' }],
      },
      {
        name: 'an aliased import in a component',
        filename: 'src/platform/billing/components/UnifiedPricingTable.vue',
        code: `import { receiveServerFact as fact } from '@/platform/serverFacts/serverFact'`,
        errors: [{ messageId: 'stray' }],
      },
    ],
  },
)
