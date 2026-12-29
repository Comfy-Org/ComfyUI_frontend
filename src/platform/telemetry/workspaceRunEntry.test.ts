import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { LGraph } from '@/lib/litegraph/src/litegraph'

import {
  createWorkspaceRunEntry,
  isWorkspaceTemplateEntryAbandoned,
  markWorkspaceRunEntryConsumed,
  trackWorkspaceTemplateEntry,
} from './workspaceRunEntry'

const launch = new URL(
  'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
)
function createEditor() {
  return {
    workflowId: 'initial-tab',
    graph: new LGraph(),
    graphGeneration: 0,
    deploymentConfirmed: true,
  }
}

function createAuthReturnFixture() {
  const component = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component },
      {
        path: '/cloud',
        component,
        children: [
          { path: 'login', component },
          { path: 'workspace-account', component },
        ],
      },
    ],
  })
  const previousFullPath =
    '/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&workspace=team&workspace_shell_ui_version=0.1.26'
  const login = router.resolve({
    path: '/cloud/login',
    query: {
      previousFullPath: encodeURIComponent(previousFullPath),
      switchAccount: 'true',
    },
  }).fullPath
  const history = { state: {}, replaceState: vi.fn() }
  const entry = createWorkspaceRunEntry()
  entry.captureStartup(new URL(login, launch), history, router)
  return { entry, history, router, login, previousFullPath }
}

describe('Workspace run entry', () => {
  let editor: ReturnType<typeof createEditor>
  beforeEach(() => {
    editor = createEditor()
  })

  it('attributes the original Workspace editor after reloading Cloud login', async () => {
    const { entry, history, router, login, previousFullPath } =
      createAuthReturnFixture()

    await router.push(login)
    expect(entry.isPending).toBe(false)
    expect(history.replaceState).not.toHaveBeenCalled()
    await router.replace({
      path: '/cloud/workspace-account',
      query: router.currentRoute.value.query,
    })
    await router.replace(previousFullPath)
    entry.bind({ ...editor, activeWorkspaceId: 'team' })

    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
      product_version: '0.1.26',
    })
  })

  it('ignores a late Workspace navigation after auth returns to the ordinary editor', async () => {
    const { entry, router, login, previousFullPath } = createAuthReturnFixture()
    await router.push(login)
    await router.replace({
      path: '/cloud/workspace-account',
      query: router.currentRoute.value.query,
    })
    await router.replace('/')
    await router.replace(previousFullPath)
    entry.bind({ ...editor, activeWorkspaceId: 'team' })

    expect(entry.forRun(editor.workflowId, editor.graph)).toBeUndefined()
  })

  it('keeps a replacement template eligible on the same history entry', () => {
    const previousState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(previousState, ''))
    const original = { template: 'original', deployment: 'dep-1' }
    const abandon = trackWorkspaceTemplateEntry(window.history, original)
    abandon()

    expect(
      isWorkspaceTemplateEntryAbandoned(window.history, {
        template: 'original',
      }),
    ).toBe(true)
    expect(
      isWorkspaceTemplateEntryAbandoned(window.history, {
        template: 'replacement',
        deployment: 'dep-1',
      }),
    ).toBe(false)
    expect(
      isWorkspaceTemplateEntryAbandoned(window.history, {
        template: 'original',
        deployment: 'dep-2',
      }),
    ).toBe(false)
  })

  it('attributes a replacement template while the original launch is pending', () => {
    const historyState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(historyState, ''))
    const original = new URL(
      `${launch.href}&template=original&workspace=team&deployment=linked&workspace_shell_ui_version=0.1.24`,
    )
    createWorkspaceRunEntry().capture(original, window.history)

    const entry = createWorkspaceRunEntry()
    entry.capture(
      new URL(`${launch.href}&template=replacement`),
      window.history,
    )
    entry.bind({
      ...editor,
      activeWorkspaceId: 'personal',
      activeDeploymentId: null,
      loadedTemplateId: 'replacement',
    })

    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })
  })

  it('attributes a replacement template after the original launch settles', () => {
    const historyState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(historyState, ''))
    const original = new URL(
      `${launch.href}&template=original&workspace=team&deployment=linked&workspace_shell_ui_version=0.1.24`,
    )
    createWorkspaceRunEntry().capture(original, window.history)
    markWorkspaceRunEntryConsumed(window.history)

    const entry = createWorkspaceRunEntry()
    entry.capture(
      new URL(`${launch.href}&template=replacement`),
      window.history,
    )
    entry.bind({
      ...editor,
      activeWorkspaceId: 'personal',
      activeDeploymentId: null,
      loadedTemplateId: 'replacement',
    })

    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })
  })

  it('retains the originating Web release through a pending deployment reload', () => {
    const historyState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(historyState, ''))
    createWorkspaceRunEntry().capture(
      new URL(
        `${launch.href}&deployment=linked&workspace_shell_ui_version=0.1.24`,
      ),
      window.history,
    )

    const entry = createWorkspaceRunEntry()
    entry.capture(launch, window.history)
    entry.bind({ ...editor, activeDeploymentId: 'linked' })

    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
      product_version: '0.1.24',
    })
  })

  it.for(['0.0.0-stage', '0.0.1-contributor.1', '0.1.25-rc.2'])(
    'retains an official shell prerelease %s',
    (version) => {
      const url = new URL(launch)
      url.searchParams.set('workspace_shell_ui_version', version)
      const entry = createWorkspaceRunEntry()
      entry.capture(url)
      entry.bind(editor)

      expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
        workspace_target: 'workspace_web',
        product_version: version,
      })
    },
  )

  it.for([
    'workspace_shell_ui_version=',
    'workspace_shell_ui_version=0.01.24',
    'workspace_shell_ui_version=0.1.24%0A',
    'workspace_shell_ui_version=0.1.24%2Bidentity',
    'workspace_shell_ui_version=0.1.24&workspace_shell_ui_version=0.1.25',
    'workspace_shell_ui_version=1234567.1.24',
  ])('omits an unverified Web release in %s', (query) => {
    const entry = createWorkspaceRunEntry()
    entry.capture(new URL(`${launch.href}&${query}`))
    entry.bind(editor)

    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })
  })

  it('attributes repeated eligible runs while the original editor workflow remains active', () => {
    const entry = createWorkspaceRunEntry()
    entry.capture(launch)
    entry.bind(editor)
    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })
    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })
    entry.leaveRoute()
    expect(entry.forRun(editor.workflowId, editor.graph)).toBeUndefined()
  })

  it.for([
    'https://cloud.comfy.org/?workspace_sign_in=1',
    'https://cloud.comfy.org/?workspace_shell_ui_version=0.1.24',
    'https://cloud.comfy.org/?utm_source=comfy_desktop&utm_medium=product&utm_campaign=workspace',
    `${launch.href}&utm_source=comfy_desktop`,
    launch.href.replace('cloud.comfy.org', 'cloud.comfy.org.example.test'),
    launch.href.replace('https:', 'http:'),
  ])('leaves unverified entry %s unattributed', (url) => {
    const entry = createWorkspaceRunEntry()
    entry.capture(new URL(url))
    entry.bind(editor)
    expect(entry.forRun(editor.workflowId, editor.graph)).toBeUndefined()
  })

  it('ignores old launch tags after the browser reloads a settled entry', () => {
    const entry = createWorkspaceRunEntry()
    entry.capture(launch, {
      state: { workspaceRunEntryConsumed: true },
      replaceState: vi.fn(),
    })
    expect(entry.bind(editor)).toBe(false)
    expect(entry.forRun(editor.workflowId, editor.graph)).toBeUndefined()
  })

  it.for([
    { activeDeploymentId: 'linked', attribution: 'workspace_web' },
    { activeDeploymentId: 'fallback', attribution: undefined },
  ])(
    'checks the linked deployment after the loader strips it and reloads ($activeDeploymentId)',
    ({ activeDeploymentId, attribution }) => {
      const historyState: unknown = window.history.state
      onTestFinished(() => window.history.replaceState(historyState, ''))

      createWorkspaceRunEntry().capture(
        new URL(`${launch.href}&deployment=linked`),
        window.history,
      )
      const reloaded = createWorkspaceRunEntry()
      reloaded.capture(launch, window.history)
      reloaded.bind({ ...editor, activeDeploymentId })

      expect(reloaded.forRun(editor.workflowId, editor.graph)).toEqual(
        attribution && { workspace_target: attribution },
      )
    },
  )

  it.for([
    { activeWorkspaceId: 'linked', attribution: 'workspace_web' },
    { activeWorkspaceId: 'fallback', attribution: undefined },
  ])(
    'checks the linked workspace after reloading on standard ($activeWorkspaceId)',
    ({ activeWorkspaceId, attribution }) => {
      const historyState: unknown = window.history.state
      onTestFinished(() => window.history.replaceState(historyState, ''))

      createWorkspaceRunEntry().capture(
        new URL(`${launch.href}&workspace=linked&deployment=standard`),
        window.history,
      )
      const reloaded = createWorkspaceRunEntry()
      reloaded.capture(launch, window.history)
      reloaded.bind({
        ...editor,
        activeWorkspaceId,
        activeDeploymentId: null,
      })

      expect(reloaded.forRun(editor.workflowId, editor.graph)).toEqual(
        attribution && { workspace_target: attribution },
      )
    },
  )

  it.for([
    { loadedTemplateId: 'linked', attribution: 'workspace_web' },
    { loadedTemplateId: undefined, attribution: undefined },
  ])(
    'requires the template to load after a deployment or workspace reload ($loadedTemplateId)',
    ({ loadedTemplateId, attribution }) => {
      const historyState: unknown = window.history.state
      onTestFinished(() => window.history.replaceState(historyState, ''))

      createWorkspaceRunEntry().capture(
        new URL(
          `${launch.href}&template=linked&workspace=team&deployment=standard`,
        ),
        window.history,
      )
      const reloaded = createWorkspaceRunEntry()
      reloaded.capture(launch, window.history)
      reloaded.bind({
        ...editor,
        activeWorkspaceId: 'team',
        activeDeploymentId: null,
        loadedTemplateId,
      })

      expect(reloaded.forRun(editor.workflowId, editor.graph)).toEqual(
        attribution && { workspace_target: attribution },
      )
    },
  )

  it('requires the linked template or deployment to be the active entry', () => {
    const template = createWorkspaceRunEntry()
    template.capture(new URL(`${launch.href}&template=image`))
    template.bind({ ...editor, loadedTemplateId: 'image' })
    expect(template.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })

    const failedTemplate = createWorkspaceRunEntry()
    failedTemplate.capture(new URL(`${launch.href}&template=image`))
    failedTemplate.bind(editor)
    expect(
      failedTemplate.forRun(editor.workflowId, editor.graph),
    ).toBeUndefined()

    const deployment = createWorkspaceRunEntry()
    deployment.capture(new URL(`${launch.href}&deployment=expected`))
    deployment.bind({ ...editor, activeDeploymentId: 'other' })
    expect(deployment.forRun(editor.workflowId, editor.graph)).toBeUndefined()
  })

  it('attributes later Runs on the confirmed workflow after an untagged early Run', () => {
    const entry = createWorkspaceRunEntry()
    entry.capture(launch)
    expect(entry.forRun(editor.workflowId, editor.graph)).toBeUndefined()
    expect(entry.bind(editor)).toBe(true)
    expect(entry.forRun(editor.workflowId, editor.graph)).toEqual({
      workspace_target: 'workspace_web',
    })
  })

  it('ends attribution when a different graph reuses the workflow ID and generation', () => {
    const entry = createWorkspaceRunEntry()
    const originalGraph = new LGraph()
    const replacementGraph = new LGraph()
    beginGraphLoad(originalGraph)
    endGraphLoad(originalGraph)
    beginGraphLoad(replacementGraph)
    endGraphLoad(replacementGraph)
    const startup = { ...editor, graph: originalGraph, graphGeneration: 1 }
    entry.capture(launch)
    entry.bind(startup)

    expect(entry.forRun(editor.workflowId, originalGraph)).toEqual({
      workspace_target: 'workspace_web',
    })
    expect(entry.forRun(editor.workflowId, replacementGraph)).toBeUndefined()
  })

  it('forgets the entry after a workflow switch or in-place graph replacement', () => {
    const switched = createWorkspaceRunEntry()
    switched.capture(launch)
    switched.bind(editor)
    switched.leaveWorkflow('another-tab')
    switched.bind(editor)
    expect(switched.forRun(editor.workflowId, editor.graph)).toBeUndefined()

    const replaced = createWorkspaceRunEntry()
    const graph = new LGraph()
    replaced.capture(launch)
    replaced.bind({ ...editor, graph })
    beginGraphLoad(graph)
    endGraphLoad(graph)

    expect(replaced.forRun(editor.workflowId, graph)).toBeUndefined()
  })
})
