import { render } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import ComfyActionbar from '@/components/actionbar/ComfyActionbar.vue'
import { i18n } from '@/i18n'
import { coachmarkElements } from '@/platform/onboarding/coachmarkRegistry'
import { vCoachmark } from '@/platform/onboarding/vCoachmark'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
let runButtonReady: Promise<void> | null = null

vi.mock(
  import('@/components/actionbar/ComfyRunButton/ComfyRunButton.vue'),
  async () => {
    const { defineComponent } = await import('vue')
    return {
      default: defineComponent({
        async setup() {
          if (runButtonReady) await runButtonReady
        },
        template: '<button type="button">Run</button><span />',
      }),
    }
  },
)

const renderActionbar = (showRunProgressBar: boolean) => {
  const dockedProgressContainer = document.createElement('div')
  document.body.appendChild(dockedProgressContainer)

  const pinia = getActivePinia()!
  useSettingStore().settingValues = {
    'Comfy.UseNewMenu': 'Top',
    'Comfy.Queue.QPOV2': true,
    'Comfy.Queue.ShowRunProgressBar': showRunProgressBar,
  }

  const rendered = render(ComfyActionbar, {
    container: document.body.appendChild(document.createElement('div')),
    props: {
      dockedProgressContainer,
      queueOverlayExpanded: false,
    },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        Badge: true,
        QueueInlineProgress: true,
        FreeTierQuota: true,
        PartnerNodesRunCaption: true,
        DeploymentSwitcher: {
          template: '<div data-testid="deployment-switcher" />',
        },
      },
      directives: {
        coachmark: vCoachmark,
      },
    },
  })

  return { dockedProgressContainer, rendered }
}

describe('ComfyActionbar', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('registers the resolved run button as a coachmark target', async () => {
    const { dockedProgressContainer, rendered } = renderActionbar(false)

    try {
      await rendered.findByText('Run')
      await nextTick()

      expect(coachmarkElements('first-run-run-button')).toHaveLength(1)
    } finally {
      dockedProgressContainer.remove()
    }
  })

  it('teleports inline progress when run progress bar is enabled', async () => {
    const { dockedProgressContainer } = renderActionbar(true)

    try {
      await nextTick()

      /* oxlint-disable testing-library/no-node-access -- Teleport target verification requires scoping to the container element */
      expect(
        dockedProgressContainer.querySelector(
          '[data-testid="queue-inline-progress"]',
        ),
      ).not.toBeNull()
      /* oxlint-enable testing-library/no-node-access */
    } finally {
      dockedProgressContainer.remove()
    }
  })

  it('does not teleport inline progress when run progress bar is disabled', async () => {
    const { dockedProgressContainer } = renderActionbar(false)

    try {
      await nextTick()

      /* oxlint-disable testing-library/no-node-access -- Teleport target verification requires scoping to the container element */
      expect(
        dockedProgressContainer.querySelector(
          '[data-testid="queue-inline-progress"]',
        ),
      ).toBeNull()
      /* oxlint-enable testing-library/no-node-access */
    } finally {
      dockedProgressContainer.remove()
    }
  })
})

describe('ComfyActionbar deployment switcher', () => {
  it('puts the engine button before the Run button', async () => {
    const { dockedProgressContainer, rendered } = renderActionbar(false)
    onTestFinished(() => dockedProgressContainer.remove())

    const run = await rendered.findByText('Run')
    expect(
      rendered.getByTestId('deployment-switcher').compareDocumentPosition(run) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})

describe('ComfyActionbar floating position', () => {
  it('pulls a bar parked at the right edge back on screen when it grows', async () => {
    const observedCallbacks = new Map<Element, ResizeObserverCallback>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly callback: ResizeObserverCallback
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback
        }
        observe(target: Element) {
          observedCallbacks.set(target, this.callback)
        }
        unobserve() {}
        disconnect() {}
      },
    )
    let panelWidth = 200
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      () => panelWidth,
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    localStorage.setItem('Comfy.MenuPosition.Docked', 'false')
    localStorage.setItem(
      'Comfy.MenuPosition.Floating',
      JSON.stringify({ x: window.innerWidth - panelWidth, y: 100 }),
    )
    onTestFinished(() => {
      localStorage.clear()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })
    const { dockedProgressContainer, rendered } = renderActionbar(false)
    onTestFinished(() => dockedProgressContainer.remove())
    await rendered.findByText('Run')
    await nextTick()

    const panel = rendered.getByTestId('actionbar-panel')
    expect(observedCallbacks.has(panel)).toBe(true)
    panelWidth = 400
    observedCallbacks.get(panel)?.([], new ResizeObserver(() => {}))
    await nextTick()

    expect(panel.style.left).toBe(`${window.innerWidth - 400}px`)
  })
})

describe('ComfyActionbar project permissions', () => {
  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true,
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['projects off', null, null, true],
  ] as const)(
    'shows Run button = %s for %s',
    async ([, response, projectId, expected]) => {
      onTestFinished(() => setSelectedProjectId(undefined))
      if (response) {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }
      const { dockedProgressContainer, rendered } = renderActionbar(false)
      onTestFinished(() => dockedProgressContainer.remove())
      await nextTick()

      if (expected) {
        expect(await rendered.findByText('Run')).toBeInTheDocument()
      } else {
        expect(rendered.queryByText('Run')).toBeNull()
      }
    },
  )

  it('restores saved floating position for a viewer when the Run button is hidden', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    localStorage.setItem('Comfy.MenuPosition.Docked', 'false')
    localStorage.setItem(
      'Comfy.MenuPosition.Floating',
      JSON.stringify({ x: 240, y: 180 }),
    )
    onTestFinished(() => {
      setSelectedProjectId(undefined)
      localStorage.clear()
      vi.restoreAllMocks()
    })

    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.viewer,
    )
    const store = useProjectsStore()
    await store.load()
    store.select('proj-studio')

    const { dockedProgressContainer, rendered } = renderActionbar(false)
    onTestFinished(() => dockedProgressContainer.remove())
    await nextTick()
    await nextTick()

    expect(rendered.queryByText('Run')).toBeNull()
    const panel = rendered.getByTestId('actionbar-panel')
    expect(panel.style.left).toBe('240px')
    expect(panel.style.top).toBe('180px')
  })

  it('applies saved floating position when queue permission flips true -> false before Suspense resolves, and re-applies on false -> true', async () => {
    let resolveRunButton!: () => void
    runButtonReady = new Promise<void>((resolve) => {
      resolveRunButton = resolve
    })
    let panelWidth = 200
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      () => panelWidth,
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    localStorage.setItem('Comfy.MenuPosition.Docked', 'false')
    localStorage.setItem(
      'Comfy.MenuPosition.Floating',
      JSON.stringify({ x: window.innerWidth - 200, y: 180 }),
    )
    onTestFinished(() => {
      runButtonReady = null
      setSelectedProjectId(undefined)
      localStorage.clear()
      vi.restoreAllMocks()
    })

    const { dockedProgressContainer, rendered } = renderActionbar(false)
    onTestFinished(() => dockedProgressContainer.remove())
    await nextTick()

    const panel = rendered.getByTestId('actionbar-panel')
    expect(panel.style.left).toBe('0px')

    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.viewer,
    )
    const store = useProjectsStore()
    await store.load()
    store.select('proj-studio')
    await vi.waitFor(() => {
      expect(rendered.queryByText('Run')).toBeNull()
      expect(panel.style.left).toBe(`${window.innerWidth - 200}px`)
      expect(panel.style.top).toBe('180px')
    })

    panelWidth = 360
    runButtonReady = null
    resolveRunButton()
    store.select('proj-default')
    await rendered.findByText('Run')
    await vi.waitFor(() => {
      expect(panel.style.left).toBe(`${window.innerWidth - 360}px`)
      expect(panel.style.top).toBe('180px')
    })
  })
})
