import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useDeploymentSelection } from '@/platform/workspace/ports/deploymentSelection'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

import {
  trackDeploymentRunAttempt,
  useDeploymentRunPresentation,
} from './deploymentRun'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))
vi.mock(import('@/platform/workspace/ports/deploymentSelection'))
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'))

beforeEach(() => {
  vi.stubEnv('VITE_DEPLOYMENT_RUN_ELIGIBILITY', 'true')
  vi.mocked(useFeatureFlags().flags).customDeploymentsEditorEnabled = true
  vi.mocked(useWorkspaceIdentity).mockReturnValue(
    fromPartial({ activeWorkspaceId: 'ws-1' }),
  )
  vi.mocked(useDeploymentSelection).mockReturnValue(
    fromPartial({ ready: true, target: 'dep-1' }),
  )
})

it('reports the displayed action when Run replaces Subscribe', async () => {
  const action = ref<'subscribe' | 'run'>('subscribe')
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const pending = computed(() => false)
  scope.run(() => useDeploymentRunPresentation(() => action.value, pending))
  action.value = 'run'
  await nextTick()

  const track = vi.mocked(useTelemetry()!.trackCustomDeploymentEvent)
  expect(track.mock.calls.map(([event]) => event)).toEqual([
    {
      name: 'platform:editor_deployment_action_shown',
      properties: {
        workspace_id: 'ws-1',
        deployment_id: 'dep-1',
        action: 'subscribe',
      },
    },
    {
      name: 'platform:editor_deployment_action_shown',
      properties: {
        workspace_id: 'ws-1',
        deployment_id: 'dep-1',
        action: 'run',
      },
    },
  ])
})

it.for([
  { status: 402, error: { type: 'PAYMENT_REQUIRED' } },
  { status: 403, error: { code: 'project_frozen' } },
  { status: 400, error: { type: 'PLATFORM_REFUSED' } },
  { status: 400, error: { details: 'deployment_not_permitted' } },
  { status: 409, error: { type: 'RELEASE_CHANGED' } },
])(
  'attributes the $status refusal $error to the attempted deployment after a switch',
  ({ status, error }) => {
    const refused = trackDeploymentRunAttempt('ws-1')
    vi.mocked(useDeploymentSelection).mockReturnValue(
      fromPartial({ ready: true, target: 'dep-2' }),
    )
    refused?.(new PromptExecutionError({ error }, status))

    const track = vi.mocked(useTelemetry()!.trackCustomDeploymentEvent)
    expect(track.mock.calls.map(([event]) => event)).toEqual([
      {
        name: 'platform:editor_deployment_run_attempted',
        properties: { workspace_id: 'ws-1', deployment_id: 'dep-1' },
      },
      {
        name: 'platform:editor_deployment_run_refused',
        properties: { workspace_id: 'ws-1', deployment_id: 'dep-1' },
      },
    ])
  },
)

it.for([
  {
    status: 400,
    response: { error: { type: 'prompt_outputs_failed_validation' } },
  },
  { status: 401, response: {} },
  { status: 429, response: {} },
  { status: 503, response: { error_type: 'budget_check_unavailable' } },
])('does not count a $status failure as a refusal', ({ status, response }) => {
  const refused = trackDeploymentRunAttempt('ws-1')
  refused?.(new PromptExecutionError(response, status))

  const track = vi.mocked(useTelemetry()!.trackCustomDeploymentEvent)
  expect(track.mock.calls.map(([event]) => event.name)).toEqual([
    'platform:editor_deployment_run_attempted',
  ])
})

it('sends no deployment events in the default build', () => {
  vi.stubEnv('VITE_DEPLOYMENT_RUN_ELIGIBILITY', undefined)
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const pending = computed(() => false)
  scope.run(() => useDeploymentRunPresentation(() => 'run', pending))
  trackDeploymentRunAttempt('ws-1')?.(new PromptExecutionError({}, 402))
  expect(useTelemetry()!.trackCustomDeploymentEvent).not.toHaveBeenCalled()
})
