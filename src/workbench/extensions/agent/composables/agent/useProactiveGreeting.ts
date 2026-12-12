import type { AgentUsageStatusResponse } from '@comfyorg/ingest-types'
import type {
  ProactiveGreetingEnrolledMetadata,
  ProactiveGreetingTelemetryContext
} from '@comfyorg/telemetry/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import type {
  AgentGreeting,
  AgentGreetingAssignment
} from '@/workbench/extensions/agent/types/proactiveGreeting'

type UsageState =
  | { status: 'unknown' }
  | { status: 'eligible'; scope: string }
  | { status: 'enrolling'; scope: string }
  | {
      status: 'never-sent'
      scope: string
      canvas: AgentGreeting['canvas']
      copyLocale?: string
    }
  | { status: 'has-sent'; scope: string }

interface Options {
  assignment: () => AgentGreetingAssignment | undefined
  identity: () => { userId: string | null; workspaceId: string | null }
  active: () => boolean
  /**
   * Whether the panel would render the greeting right now (empty chat, no
   * chat opening, no follow landing). Exposure waits until this is true so
   * it only records greetings a user could actually see. Defaults to true.
   */
  visible?: () => boolean
  canvas: () => AgentGreeting['canvas']
  copyLocale?: (greeting: AgentGreeting) => string | undefined
  getUsageStatus: (options: {
    signal: AbortSignal
  }) => Promise<AgentUsageStatusResponse>
  requireLocalInstallation?: boolean
  onEnrolled: (
    metadata: ProactiveGreetingEnrolledMetadata,
    signal: AbortSignal
  ) => boolean | Promise<boolean>
}

export function useProactiveGreeting(options: Options) {
  const state = shallowRef<UsageState>({ status: 'unknown' })
  const enrollment = shallowRef<{
    scope: string
    telemetry: ProactiveGreetingTelemetryContext
  }>()
  const scope = computed(() => {
    const identity = options.identity()
    return identity.userId && identity.workspaceId
      ? JSON.stringify([identity.userId, identity.workspaceId])
      : null
  })
  const assignment = computed(() => {
    const candidate = options.assignment()
    const identity = options.identity()
    return candidate?.userId === identity.userId &&
      candidate.workspaceId === identity.workspaceId
      ? candidate
      : undefined
  })
  let controller: AbortController | undefined
  let generation = 0
  let disposed = false
  const isVisible = (): boolean => options.visible?.() ?? true

  function invalidate(): void {
    ++generation
    controller?.abort()
    controller = undefined
  }

  async function refresh(): Promise<void> {
    if (disposed) return
    invalidate()
    const currentScope = scope.value
    if (state.value.status === 'has-sent' && state.value.scope === currentScope)
      return
    if (!options.active() || !assignment.value?.telemetry || !currentScope) {
      state.value = { status: 'unknown' }
      return
    }
    state.value = { status: 'unknown' }
    await readUsageStatus(currentScope)
  }

  function staleCheck(
    request: AbortController,
    currentScope: string
  ): () => boolean {
    const currentGeneration = generation
    return () =>
      request.signal.aborted ||
      currentGeneration !== generation ||
      currentScope !== scope.value
  }

  function reportFailure(error: unknown): void {
    state.value = { status: 'unknown' }
    reportError(error, {
      surface: 'agent',
      errorType: 'failure_loading_agent_usage_status',
      level: 'warning'
    })
  }

  async function readUsageStatus(currentScope: string): Promise<void> {
    const request = new AbortController()
    controller = request
    const isStale = staleCheck(request, currentScope)
    try {
      const result = await options.getUsageStatus({ signal: request.signal })
      if (isStale() || !matchesUsageScope(result)) return
      if (result.has_used_agent) {
        state.value = { status: 'has-sent', scope: currentScope }
        return
      }
      state.value = { status: 'eligible', scope: currentScope }
    } catch (error) {
      if (!isStale()) reportFailure(error)
      return
    }
    await enrollIfVisible()
  }

  async function enrollIfVisible(): Promise<void> {
    const current = state.value
    const request = controller
    if (
      disposed ||
      !request ||
      current.status !== 'eligible' ||
      current.scope !== scope.value ||
      !isVisible()
    )
      return
    state.value = { status: 'enrolling', scope: current.scope }
    const isStale = staleCheck(request, current.scope)
    try {
      await enroll(current.scope, isStale)
    } catch (error) {
      if (!isStale()) reportFailure(error)
    }
  }

  function matchesUsageScope(result: AgentUsageStatusResponse): boolean {
    return (
      !options.requireLocalInstallation || result.scope === 'local_installation'
    )
  }

  async function enroll(
    currentScope: string,
    isStale: () => boolean
  ): Promise<void> {
    const current = assignment.value
    if (!current?.telemetry) return
    const candidate = { variant: current.variant, canvas: options.canvas() }
    const copyLocale = options.copyLocale?.(candidate)
    const admitted = await options.onEnrolled(
      {
        ...current.telemetry,
        canvas_state: candidate.canvas,
        ...(copyLocale && { copy_locale: copyLocale })
      },
      controller?.signal ?? AbortSignal.abort()
    )
    if (isStale()) return
    if (!admitted) {
      if (enrollment.value?.scope === currentScope) enrollment.value = undefined
      state.value = { status: 'unknown' }
      return
    }
    enrollment.value = {
      scope: currentScope,
      telemetry: { ...current.telemetry }
    }
    state.value = {
      status: 'never-sent',
      scope: currentScope,
      canvas: candidate.canvas,
      copyLocale
    }
  }

  function accepted(sentScope: string | null): void {
    if (disposed || !sentScope || sentScope !== scope.value) return
    invalidate()
    state.value = { status: 'has-sent', scope: sentScope }
  }

  watch([scope, assignment, options.active], () => void refresh(), {
    immediate: true,
    flush: 'sync'
  })
  watch(
    isVisible,
    (visible) => {
      if (visible) void enrollIfVisible()
    },
    { flush: 'sync' }
  )
  onScopeDispose(() => {
    disposed = true
    invalidate()
  })
  const greeting = computed<AgentGreeting | undefined>(() => {
    if (
      !options.active() ||
      !assignment.value ||
      state.value.status !== 'never-sent' ||
      state.value.scope !== scope.value
    )
      return
    // The exposure row recorded this canvas state, so the copy uses it too.
    const { canvas, copyLocale } = state.value
    return {
      variant: assignment.value.variant,
      canvas,
      ...(copyLocale && { copyLocale })
    }
  })
  const attribution = computed(() => {
    const enrolled = enrollment.value
    const current = assignment.value?.telemetry
    if (
      enrolled?.scope === scope.value &&
      current?.group_key === enrolled.telemetry.group_key &&
      current.variant === enrolled.telemetry.variant
    )
      return enrolled.telemetry
  })
  return { greeting, scope, attribution, refresh, accepted }
}
