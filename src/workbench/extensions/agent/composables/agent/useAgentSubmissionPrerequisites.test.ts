import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { EffectScope } from 'vue'

import { ensureSignedIn, hasAgentCredential } from '@/platform/auth/agentAuth'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConsentStore } from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import type { AgentSubmissionPrerequisitesOptions } from './useAgentSubmissionPrerequisites'
import { useAgentSubmissionPrerequisites } from './useAgentSubmissionPrerequisites'

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/auth/agentAuth'))

type WithConsent = AgentSubmissionPrerequisitesOptions['withConsent']

const scopes: EffectScope[] = []
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
})

beforeEach(() => {
  vi.mocked(hasAgentCredential).mockReturnValue(true)
  vi.mocked(ensureSignedIn).mockResolvedValue(true)
})

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

function setup(overrides: Partial<AgentSubmissionPrerequisitesOptions> = {}) {
  const consentStore = useAgentConsentStore()
  Object.assign(consentStore, { accepted: true, identity: 'user-a' })
  const composer = useAgentComposerStore()
  const sendGates = { hold: vi.fn(), end: vi.fn() }
  const subscription = ref<{ agentHasFunds: boolean } | null>({
    agentHasFunds: false,
  })
  const identity = ref('user-a:ws-1')
  const refresh = vi.fn(async () => undefined)
  const workspaceBilling = ref(true)
  const coachDeferred = ref(false)
  const panelVisible = ref(true)
  const withConsent = vi.fn<WithConsent>(async (_trigger, onAccept) => {
    onAccept()
  })
  const scope = effectScope()
  scopes.push(scope)
  const prerequisites = scope.run(() =>
    useAgentSubmissionPrerequisites({
      sendGates,
      withConsent,
      coachDeferred: () => coachDeferred.value,
      panelVisible: () => panelVisible.value,
      funds: {
        workspaceBilling: () => workspaceBilling.value,
        agentHasFunds: () => subscription.value?.agentHasFunds,
        identity: () => identity.value,
        subscription: () => subscription.value,
        refresh,
      },
      ...overrides,
    }),
  )!
  return {
    prerequisites,
    consentStore,
    composer,
    sendGates,
    withConsent,
    subscription,
    identity,
    refresh,
    workspaceBilling,
    coachDeferred,
    panelVisible,
  }
}

function holdSubmission(
  composer: ReturnType<typeof useAgentComposerStore>,
  clientMessageId = 'client-1',
): number {
  return composer.startGateHold(clientMessageId)
}

describe('useAgentSubmissionPrerequisites', () => {
  describe('ensureSendAllowed', () => {
    it('lets a consented, credentialed submission proceed without holding it', async () => {
      const { prerequisites, composer, sendGates, withConsent } = setup()
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(true)
      expect(withConsent).not.toHaveBeenCalled()
      expect(sendGates.hold).not.toHaveBeenCalled()
    })

    it('holds the send on consent and releases it on accept', async () => {
      const { prerequisites, composer, consentStore, sendGates, withConsent } =
        setup()
      Object.assign(consentStore, { accepted: false })
      withConsent.mockImplementation(async (_trigger, onAccept) => {
        Object.assign(consentStore, { accepted: true })
        onAccept()
      })
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(true)
      expect(sendGates.hold).toHaveBeenCalledWith('consent', 'client-1')
      expect(sendGates.end).toHaveBeenCalledWith(
        { gate: 'consent', outcome: 'released', reason: 'accepted' },
        'client-1',
      )
    })

    it.for(['declined', 'dismissed'] as const)(
      'withdraws and reports a consent %s',
      async (exit) => {
        const {
          prerequisites,
          composer,
          consentStore,
          sendGates,
          withConsent,
        } = setup()
        Object.assign(consentStore, { accepted: false })
        await Promise.resolve()
        withConsent.mockImplementation(async (_trigger, _onAccept, hooks) => {
          hooks?.onExit?.(exit)
        })
        const id = holdSubmission(composer)

        await expect(
          prerequisites.ensureSendAllowed(id, 'client-1', () => true),
        ).resolves.toBe(false)
        expect(prerequisites.consentSkipped.value).toBe(true)
        expect(sendGates.end).toHaveBeenCalledWith(
          { gate: 'consent', outcome: 'dropped', reason: exit },
          'client-1',
        )
      },
    )

    it.for([false, true])(
      'leaves composer notice visibility at %s after queued Skip',
      async (visible) => {
        const { prerequisites, consentStore, withConsent } = setup()
        Object.assign(consentStore, { accepted: false })
        await Promise.resolve()
        withConsent.mockImplementation(async (_trigger, _onAccept, hooks) => {
          hooks?.onExit?.('declined')
        })
        prerequisites.consentSkipped.value = visible
        await expect(
          prerequisites.ensureSendAllowed(undefined, 'queued', () => true),
        ).resolves.toBe(false)
        expect(prerequisites.consentSkipped.value).toBe(visible)
        expect(prerequisites.queuedConsentSkipped.value).toBe(true)
        Object.assign(consentStore, { identity: 'user-b' })
        await Promise.resolve()
        expect(prerequisites.queuedConsentSkipped.value).toBe(false)
        expect(prerequisites.consentSkipped.value).toBe(false)
      },
    )

    it('withdraws when the identity changes while consent is pending', async () => {
      const { prerequisites, composer, consentStore, withConsent } = setup()
      Object.assign(consentStore, { accepted: false })
      withConsent.mockImplementation(async (_trigger, onAccept) => {
        Object.assign(consentStore, { accepted: true })
        onAccept()
        Object.assign(consentStore, { identity: 'user-b' })
      })
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(false)
    })

    it('withdraws when the gate hold was replaced while consent was pending', async () => {
      const { prerequisites, composer, consentStore, withConsent } = setup()
      Object.assign(consentStore, { accepted: false })
      withConsent.mockImplementation(async (_trigger, onAccept) => {
        Object.assign(consentStore, { accepted: true })
        onAccept()
        composer.cancelGateHold()
      })
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(false)
    })

    it('withdraws a submission that stopped being current after consent', async () => {
      const { prerequisites, composer, consentStore, withConsent } = setup()
      Object.assign(consentStore, { accepted: false })
      withConsent.mockImplementation(async (_trigger, onAccept) => {
        Object.assign(consentStore, { accepted: true })
        onAccept()
      })
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => false),
      ).resolves.toBe(false)
      expect(ensureSignedIn).not.toHaveBeenCalled()
    })

    it('asks for sign-in without a credential and proceeds once signed in', async () => {
      const { prerequisites, composer } = setup()
      vi.mocked(hasAgentCredential).mockReturnValue(false)
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(true)
      expect(ensureSignedIn).toHaveBeenCalledOnce()
    })

    it('withdraws when sign-in fails', async () => {
      const { prerequisites, composer } = setup()
      vi.mocked(hasAgentCredential).mockReturnValue(false)
      vi.mocked(ensureSignedIn).mockResolvedValue(false)
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(false)
    })

    it('withdraws when sign-in lands as a different identity', async () => {
      const { prerequisites, composer, consentStore } = setup()
      vi.mocked(hasAgentCredential).mockReturnValue(false)
      vi.mocked(ensureSignedIn).mockImplementation(async () => {
        Object.assign(consentStore, { identity: 'user-b' })
        return true
      })
      const id = holdSubmission(composer)

      await expect(
        prerequisites.ensureSendAllowed(id, 'client-1', () => true),
      ).resolves.toBe(false)
    })
  })

  describe('ensureRetryAllowed', () => {
    it('signs in only without a credential', async () => {
      const { prerequisites } = setup()
      await expect(prerequisites.ensureRetryAllowed()).resolves.toBe(true)
      expect(ensureSignedIn).not.toHaveBeenCalled()

      vi.mocked(hasAgentCredential).mockReturnValue(false)
      vi.mocked(ensureSignedIn).mockResolvedValue(false)
      await expect(prerequisites.ensureRetryAllowed()).resolves.toBe(false)
    })
  })

  describe('sendWithFundsRecheck', () => {
    it('sends directly outside workspace billing', async () => {
      const { prerequisites, workspaceBilling, refresh } = setup()
      workspaceBilling.value = false
      const send = vi.fn(async (onAccepted: () => void) => {
        onAccepted()
        return true
      })

      await expect(prerequisites.sendWithFundsRecheck(send)).resolves.toBe(true)
      expect(refresh).not.toHaveBeenCalled()
      expect(useAgentPanelStore().hasPendingFundsRecheck('user-a:ws-1')).toBe(
        false,
      )
    })

    it('holds a recheck from acceptance until the subscription changes', async () => {
      const { prerequisites, subscription, refresh } = setup()
      const panel = useAgentPanelStore()

      await prerequisites.sendWithFundsRecheck(async (onAccepted) => {
        onAccepted()
        return true
      })
      expect(panel.hasPendingFundsRecheck('user-a:ws-1')).toBe(true)
      expect(refresh).toHaveBeenCalledOnce()

      subscription.value = { agentHasFunds: true }
      expect(panel.hasPendingFundsRecheck('user-a:ws-1')).toBe(false)
    })

    it('starts no recheck when the send is never accepted', async () => {
      const { prerequisites, refresh } = setup()

      await expect(
        prerequisites.sendWithFundsRecheck(async () => false),
      ).resolves.toBe(false)
      expect(refresh).not.toHaveBeenCalled()
      expect(useAgentPanelStore().hasPendingFundsRecheck('user-a:ws-1')).toBe(
        false,
      )
    })
  })

  describe('dropConsentHoldOnPanelClose', () => {
    it('drops and withdraws a submission waiting on consent', async () => {
      const { prerequisites, composer, consentStore, sendGates, withConsent } =
        setup()
      Object.assign(consentStore, { accepted: false })
      const consentOpen = deferred()
      withConsent.mockImplementation(() => consentOpen.promise)
      const id = holdSubmission(composer)
      const allowed = prerequisites.ensureSendAllowed(
        id,
        'client-1',
        () => true,
      )
      const withdraw = vi.fn()

      prerequisites.dropConsentHoldOnPanelClose(withdraw)

      expect(sendGates.end).toHaveBeenCalledWith({
        gate: 'consent',
        outcome: 'dropped',
        reason: 'panel_closed',
      })
      expect(withdraw).toHaveBeenCalledWith(
        expect.objectContaining({ id, clientMessageId: 'client-1' }),
      )
      expect(composer.gateHold).toBeNull()
      consentOpen.resolve()
      await expect(allowed).resolves.toBe(false)
    })

    it.for([
      {
        panelVisible: true,
        kept: true,
        calls: 0,
        expectedId: (id: number) => id,
      },
      {
        panelVisible: false,
        kept: false,
        calls: 1,
        expectedId: () => undefined,
      },
    ])(
      'with App Mode deferring the coach and panel visible=$panelVisible, keeps the submission: $kept',
      ({ panelVisible: visible, calls, expectedId }) => {
        const {
          prerequisites,
          composer,
          consentStore,
          withConsent,
          coachDeferred,
          panelVisible,
        } = setup()
        Object.assign(consentStore, { accepted: false })
        withConsent.mockImplementation(() => new Promise(() => undefined))
        const id = holdSubmission(composer)
        void prerequisites.ensureSendAllowed(id, 'client-1', () => true)
        coachDeferred.value = true
        panelVisible.value = visible
        const withdraw = vi.fn()

        prerequisites.dropConsentHoldOnPanelClose(withdraw)

        expect(withdraw).toHaveBeenCalledTimes(calls)
        expect(composer.gateHold?.id).toBe(expectedId(id))
      },
    )

    it('leaves a hold that is not waiting on consent', () => {
      const { prerequisites, composer } = setup()
      const id = holdSubmission(composer)
      const withdraw = vi.fn()

      prerequisites.dropConsentHoldOnPanelClose(withdraw)

      expect(withdraw).not.toHaveBeenCalled()
      expect(composer.gateHold?.id).toBe(id)
    })
  })
})
