import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { WorkspaceDeploymentList } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingPackGroup } from '@/platform/workflowErrors/panel/useErrorGroups'
import { DEPLOYMENT_LISTING_FOCUS_RETRY_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { reloadForDeploymentSwitch } from '@/platform/workspace/deploymentSwitchReload'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { testI18n } from '@/utils/__tests__/testI18n'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

import DeploymentBuildActions from './DeploymentBuildActions.vue'

const mockWorkspaceApi = vi.hoisted(() => ({
  listDeployments: vi.fn(),
  getReleaseUnsupportedPacks: vi.fn(),
}))
vi.mock<unknown>(import('@/platform/workspace/api/workspaceApi'), () => ({
  workspaceApi: mockWorkspaceApi,
}))
vi.mock(import('@/platform/workspace/deploymentSwitchReload'))

const deployment: WorkspaceDeployment = {
  deployment_id: 'dep-1',
  deployment_name: 'production',
  build_id: 'build-7',
  build_name: 'video-minimax-h3 copy',
  release_id: 'rel-3',
  status: 'ready',
  created_at: '2026-10-01T00:00:00Z',
  can_start: false,
}

const missingPackGroups: MissingPackGroup[] = [
  {
    packId: null,
    nodeTypes: ['QwenImage21Cache', { type: 'TextEncodeQwenImage21' }],
    isResolving: false,
  },
]

const missingModelGroups: MissingModelGroup[] = [
  {
    directory: 'vae',
    isAssetSupported: true,
    models: [
      {
        name: 'qwen_image_2.1_vae.safetensors',
        representative: {
          name: 'qwen_image_2.1_vae.safetensors',
          nodeType: 'VAELoader',
          widgetName: 'vae_name',
          isAssetSupported: true,
          isMissing: true,
          url: 'https://huggingface.co/comfy/qwen/resolve/main/vae.safetensors',
        },
        referencingNodes: [],
      },
    ],
  },
]

function renderActions(
  props: Partial<ComponentProps<typeof DeploymentBuildActions>> = {},
) {
  render(DeploymentBuildActions, {
    props: { deployment, missingPackGroups, missingModelGroups, ...props },
    global: { plugins: [testI18n] },
  })
  return userEvent.setup()
}

describe('DeploymentBuildActions', () => {
  it.for([
    {
      build: 'is known',
      buildId: 'build-7',
      label: 'Edit build on Platform',
      path: '/profile/builds/build-7',
    },
    {
      build: 'is not in the listing',
      buildId: undefined,
      label: 'Open Builds on Platform',
      path: '/profile/builds',
    },
  ])(
    'links to "$label" on Platform when the Build id $build',
    ({ buildId, label, path }) => {
      renderActions({ deployment: { ...deployment, build_id: buildId } })

      const link = screen.getByRole('link', { name: label })
      expect(new URL(link.getAttribute('href') ?? '').pathname).toBe(path)
      expect(link).toHaveAttribute('target', '_blank')
    },
  )

  it('offers no agent button', () => {
    renderActions()

    expect(
      screen.queryByRole('button', { name: /Build with your agent/ }),
    ).not.toBeInTheDocument()
  })

  describe('with the Platform frame on', () => {
    beforeEach(() => {
      vi.spyOn(usePlatformFrameStore(), 'isAvailable').mockReturnValue(true)
      vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)
    })

    it('opens the pre-install screen with the workflow when only models are missing', async () => {
      const user = renderActions({ missingPackGroups: [] })

      await user.click(
        screen.getByRole('button', {
          name: 'Add the missing models to the build',
        }),
      )

      expect(usePlatformFrameStore().open).toHaveBeenCalledExactlyOnceWith(
        {
          step: 'preinstall',
          deploymentId: 'dep-1',
          handsOverWorkflow: true,
        },
        'errors_panel',
      )
    })

    it('opens the Build with the workflow to add the missing nodes and models', async () => {
      const user = renderActions()

      await user.click(
        screen.getByRole('button', {
          name: 'Add the missing items to the build',
        }),
      )

      expect(usePlatformFrameStore().open).toHaveBeenCalledExactlyOnceWith(
        { step: 'update', deploymentId: 'dep-1', handsOverWorkflow: true },
        'errors_panel',
      )
    })

    it('opens the Build to add nodes the panel hides, not Models alone', async () => {
      const root = new LGraph()
      root.id = toRootGraphId('3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b')
      showGraphOnCanvas(root)
      useMissingNodesErrorStore().setMissingNodeTypes(toRootGraphId(root.id), [
        'QwenImage21Cache',
      ])
      const user = renderActions({ missingPackGroups: [] })

      await user.click(
        screen.getByRole('button', {
          name: 'Add the missing items to the build',
        }),
      )

      expect(usePlatformFrameStore().open).toHaveBeenCalledExactlyOnceWith(
        { step: 'update', deploymentId: 'dep-1', handsOverWorkflow: true },
        'errors_panel',
      )
    })

    it("links to the Build's page instead of the frame when nothing is missing", () => {
      renderActions({ missingPackGroups: [], missingModelGroups: [] })

      expect(
        screen.getByRole('link', { name: 'Edit build on Platform' }),
      ).toHaveAttribute('target', '_blank')
      expect(
        screen.queryByRole('button', {
          name: 'Add the missing items to the build',
        }),
      ).toBeNull()
    })

    it('shows no new-tab icon on the button that opens the frame', () => {
      renderActions()

      expect(
        screen.getByRole('button', {
          name: 'Add the missing items to the build',
        }),
      ).not.toContainHTML('square-arrow-out-up-right')
    })

    it("opens the Build's page in a new tab when the frame can't open", async () => {
      vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(false)
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      const user = renderActions()

      await user.click(
        screen.getByRole('button', {
          name: 'Add the missing items to the build',
        }),
      )

      expect(open).toHaveBeenCalledOnce()
      const [url, target] = open.mock.calls[0]
      expect(new URL(String(url)).pathname).toBe('/profile/builds/build-7')
      expect(target).toBe('_blank')
    })
  })

  describe('while this deployment builds a new version', () => {
    const building: FollowedBuild = {
      kind: 'update',
      buildId: 'build-7',
      accountId: 'uid-ana',
      workspaceId: 'ws-1',
      deploymentId: 'dep-1',
      deploymentName: 'production',
      releaseId: 'rel-4',
      version: 4,
      previousReleaseId: 'rel-3',
      previousVersion: 3,
      stage: 'building',
      progress: null,
      startedAt: Date.now(),
    }

    beforeEach(() => {
      vi.spyOn(usePlatformFrameStore(), 'isAvailable').mockReturnValue(true)
      vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)
    })

    it('shows the build progress and opens the build on Platform instead of offering another change', async () => {
      usePlatformFrameStore().build = building
      const user = renderActions()

      const link = screen.getByRole('link', { name: /^Building v4/ })
      expect(new URL(link.getAttribute('href') ?? '').pathname).toBe(
        '/profile/builds/build-7/releases/rel-4',
      )
      expect(link).toHaveAttribute('target', '_blank')
      expect(screen.getByTestId('deployment-row-progress')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', {
          name: 'Add the missing items to the build',
        }),
      ).toBeNull()

      await user.click(link)

      expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
    })

    it('opens the deployment on Platform once the build deploys', () => {
      usePlatformFrameStore().build = { ...building, stage: 'deploying' }
      renderActions()

      const link = screen.getByRole('link', { name: 'Deploying v4' })
      expect(new URL(link.getAttribute('href') ?? '').pathname).toBe(
        '/profile/deployments/dep-1',
      )
    })

    it('links a build waiting behind another one to its version page, without the progress or time left it had when it stopped being followed', () => {
      Object.assign(usePlatformFrameStore(), {
        build: { ...building, deploymentId: 'dep-2', releaseId: 'rel-9' },
        parkedBuilds: [
          {
            ...building,
            stage: 'deploying',
            startedAt: Date.now() - 10 * 60_000,
            progress: { step: 3, of: 6 },
          },
        ],
      })
      renderActions()

      const link = screen.getByRole('link', { name: 'Deploying v4' })
      expect(new URL(link.getAttribute('href') ?? '').pathname).toMatch(
        /\/releases\//,
      )
      expect(screen.queryByText(/min left/)).not.toBeInTheDocument()
    })

    it('shows the step and time left of a build part way through', () => {
      vi.useFakeTimers({ now: 2 * 60_000, toFake: ['Date'] })
      usePlatformFrameStore().build = {
        ...building,
        startedAt: 0,
        progress: { step: 3, of: 6 },
      }
      renderActions()

      expect(screen.getByTestId('deployment-row-progress')).toHaveStyle({
        width: '33%',
      })
      expect(screen.getByText('~10 min left')).toBeInTheDocument()
      vi.useRealTimers()
    })

    it('counts the time left down as the build runs', async () => {
      vi.useFakeTimers({
        now: 2 * 60_000,
        toFake: ['Date', 'setInterval', 'clearInterval'],
      })
      usePlatformFrameStore().build = {
        ...building,
        startedAt: 0,
        progress: { step: 3, of: 6 },
      }
      renderActions()
      expect(screen.getByText('~10 min left')).toBeInTheDocument()

      await vi.advanceTimersByTimeAsync(4 * 60_000)

      expect(screen.getByText('~6 min left')).toBeInTheDocument()
      vi.useRealTimers()
    })

    it('offers the change again once a build has gone quiet past the age limit', () => {
      usePlatformFrameStore().build = {
        ...building,
        startedAt: Date.now() - 3 * 60 * 60_000,
      }
      renderActions()

      expect(
        screen.getByRole('button', {
          name: 'Add the missing items to the build',
        }),
      ).toBeInTheDocument()
    })

    it('still offers the change while another deployment builds', () => {
      usePlatformFrameStore().build = { ...building, deploymentId: 'dep-2' }
      renderActions()

      expect(
        screen.getByRole('button', {
          name: 'Add the missing items to the build',
        }),
      ).toBeInTheDocument()
    })
  })

  describe('once the deployment changed after the page loaded', () => {
    function listingOn(running: WorkspaceDeployment): WorkspaceDeploymentList {
      return {
        builds_visible: true,
        pick_required: false,
        picked_deployment_id: running.deployment_id,
        pick_source: 'browser',
        items: [running],
      }
    }

    async function bootOn(running: WorkspaceDeployment) {
      mockWorkspaceApi.listDeployments.mockResolvedValue(listingOn(running))
      await useDeploymentPickStore().loadOnce()
    }

    function returnToTheEditor() {
      window.dispatchEvent(new Event('focus'))
    }

    beforeEach(() => {
      mockWorkspaceApi.getReleaseUnsupportedPacks.mockResolvedValue({
        release_id: null,
        packs: [],
      })
      Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
    })

    it.for([
      {
        change: 'a new release',
        now: { ...deployment, release_id: 'rel-4' },
        message:
          'This deployment now runs a different Release. Reload to get its nodes.',
      },
      {
        change: 'on another deployment',
        now: {
          ...deployment,
          deployment_id: 'dep-2',
          deployment_name: 'staging',
          release_id: 'rel-9',
        },
        message:
          /This browser now runs on .*staging.*Reload to get its nodes\./,
      },
    ])(
      'offers a reload instead of the Build when it runs $change',
      async ({ now, message }) => {
        await bootOn(deployment)
        const user = renderActions()
        mockWorkspaceApi.listDeployments.mockResolvedValue(listingOn(now))

        returnToTheEditor()

        expect(await screen.findByText(message)).toBeInTheDocument()
        expect(
          screen.queryByRole('link', { name: /on Platform/ }),
        ).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Reload' }))
        await waitFor(() =>
          expect(reloadForDeploymentSwitch).toHaveBeenCalledOnce(),
        )
      },
    )

    it('checks for a change at most once a minute as the user returns', async () => {
      await bootOn(deployment)
      renderActions()
      mockWorkspaceApi.listDeployments.mockClear()

      returnToTheEditor()
      returnToTheEditor()
      expect(mockWorkspaceApi.listDeployments).toHaveBeenCalledOnce()

      vi.advanceTimersByTime(DEPLOYMENT_LISTING_FOCUS_RETRY_MS)
      returnToTheEditor()
      expect(mockWorkspaceApi.listDeployments).toHaveBeenCalledTimes(2)
    })
  })
})
