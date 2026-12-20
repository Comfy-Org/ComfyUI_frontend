import type { Meta, StoryObj } from '@storybook/vue3-vite'

import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentPickState } from '@/platform/workspace/deploymentPickState'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

import DeploymentSwitcher from './DeploymentSwitcher.vue'

const meta: Meta<typeof DeploymentSwitcher> = {
  title: 'Components/DeploymentSwitcher',
  component: DeploymentSwitcher,
  tags: ['autodocs'],
  args: { onTeamPlan: true },
  parameters: { layout: 'centered' },
  decorators: [
    (story) => ({
      components: { story },
      template:
        '<div class="flex h-10 items-center gap-2 floating-panel"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

const studioProd: WorkspaceDeployment = {
  deployment_id: 'dep-f24d36bb-fd1f-4cd7-bfa9-fe015b5cd33d',
  deployment_name: 'Studio production',
  release_id: '6f1c2b0e-3c4d-4e5f-8a9b-0c1d2e3f4a5b',
  build_id: 'b-1',
  build_name: 'Studio Build',
  release_version: 2,
  status: 'ready',
  can_start: false,
  created_at: '2026-09-16T18:00:00Z',
}

const studioStaging: WorkspaceDeployment = {
  deployment_id: 'dep-0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  deployment_name: 'Studio staging',
  release_id: 'c4a8e2f0-5b6c-4d7e-8f90-1a2b3c4d5e6f',
  build_id: 'b-1',
  build_name: 'Studio Build',
  release_version: 3,
  status: 'starting',
  can_start: false,
  created_at: '2026-09-12T09:30:00Z',
}

const experiments: WorkspaceDeployment = {
  deployment_id: 'dep-c0ffee00-1111-4222-8333-444455556666',
  release_id: 'c0ffee00-1111-4222-8333-444455556666',
  build_id: 'b-2',
  build_name: 'Experiments',
  release_version: 3,
  status: 'stopped',
  can_start: true,
  created_at: '2026-09-15T12:00:00Z',
}

function seeded(state: DeploymentPickState): Story {
  return {
    decorators: [
      (story) => ({
        components: { story },
        setup() {
          useDeploymentPickStore().state = state
        },
        template: '<story />',
      }),
    ],
  }
}

export const Default: Story = seeded({
  phase: 'ready',
  deployments: [studioProd, experiments, studioStaging],
  pickedDeploymentId: null,
  pickSource: null,
  defaultDeploymentId: null,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: true,
})

export const Picked: Story = seeded({
  phase: 'ready',
  deployments: [studioProd, experiments, studioStaging],
  pickedDeploymentId: studioProd.deployment_id,
  pickSource: 'browser',
  defaultDeploymentId: null,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: true,
})

export const FollowingWorkspaceDefault: Story = seeded({
  phase: 'ready',
  deployments: [studioProd, experiments, studioStaging],
  pickedDeploymentId: studioProd.deployment_id,
  pickSource: 'workspace_default',
  defaultDeploymentId: studioProd.deployment_id,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: true,
})

export const OwnPickOverWorkspaceDefault: Story = seeded({
  phase: 'ready',
  deployments: [studioProd, experiments, studioStaging],
  pickedDeploymentId: experiments.deployment_id,
  pickSource: 'browser',
  defaultDeploymentId: studioProd.deployment_id,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: true,
})

export const DefaultGone: Story = seeded({
  phase: 'ready',
  deployments: [studioProd, experiments],
  pickedDeploymentId: null,
  pickSource: null,
  defaultDeploymentId: null,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: studioStaging.deployment_id,
  buildsVisible: true,
})

export const Empty: Story = seeded({
  phase: 'ready',
  deployments: [],
  pickedDeploymentId: null,
  pickSource: null,
  defaultDeploymentId: null,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: true,
})

export const BuildsHidden: Story = seeded({
  phase: 'ready',
  deployments: [
    {
      deployment_id: studioProd.deployment_id,
      deployment_name: studioProd.deployment_name,
      release_id: studioProd.release_id,
      status: 'ready',
      can_start: false,
      created_at: studioProd.created_at,
    },
    {
      deployment_id: experiments.deployment_id,
      release_id: experiments.release_id,
      status: 'stopped',
      can_start: true,
      created_at: experiments.created_at,
    },
  ],
  pickedDeploymentId: studioProd.deployment_id,
  pickSource: 'browser',
  defaultDeploymentId: null,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: false,
})

export const NamedDeployments: Story = seeded({
  phase: 'ready',
  deployments: [
    { ...studioProd, deployment_name: 'Agency A production' },
    {
      ...studioProd,
      deployment_id: studioStaging.deployment_id,
      deployment_name: 'Agency A staging',
    },
    experiments,
  ],
  pickedDeploymentId: studioProd.deployment_id,
  pickSource: 'workspace_default',
  defaultDeploymentId: studioProd.deployment_id,
  gonePickedDeploymentId: null,
  pickRequired: false,
  goneDefaultDeploymentId: null,
  buildsVisible: true,
})
