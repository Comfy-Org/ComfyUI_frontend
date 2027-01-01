import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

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
  scope.run(() => useDeploymentRunPresentation(() => action.value))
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

it('attributes a refusal to the attempted deployment after a switch', () => {
  const refused = trackDeploymentRunAttempt('ws-1')
  vi.mocked(useDeploymentSelection).mockReturnValue(
    fromPartial({ ready: true, target: 'dep-2' }),
  )
  refused?.()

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
})

it('sends no deployment events in the default build', () => {
  vi.stubEnv('VITE_DEPLOYMENT_RUN_ELIGIBILITY', undefined)
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  scope.run(() => useDeploymentRunPresentation(() => 'run'))
  trackDeploymentRunAttempt('ws-1')?.()
  expect(useTelemetry()!.trackCustomDeploymentEvent).not.toHaveBeenCalled()
})
