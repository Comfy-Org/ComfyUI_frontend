import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App as VueApp } from 'vue'
import { defineComponent, ref } from 'vue'

import App from '@/App.vue'
import {
  provideEditorTelemetryContext,
  readEditorTelemetryContext
} from '@/platform/telemetry/utils/editorTelemetryContext'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import type { ComfyApp } from '@/scripts/app'
import { useBootstrapStore } from '@/stores/bootstrapStore'

import { startEditorRuntime } from './editorRuntime'

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/telemetry/assetLoadErrorReporting'))
vi.mock(import('@/scripts/app'), () => ({ app: {} as ComfyApp }))
vi.mock(import('@/core/legacyUI/attachLegacyUI'), () => ({
  attachLegacyUI: () => () => {}
}))
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/createAskAgentPort'),
  () => ({
    createAskAgentPort: () => ({
      canAskAgent: ref(true),
      askAgentAboutIssues: vi.fn(async () => {})
    })
  })
)

function probe(testId: string) {
  return defineComponent({
    setup() {
      return { reached: useAskAgentPort().canAskAgent }
    },
    template: `<div data-testid="${testId}">{{ reached ? 'reached' : 'fallback' }}</div>`
  })
}

vi.mock(import('@/components/dialog/GlobalDialog.vue'), () => ({
  default: probe('dialog-subtree')
}))

function renderWithEditorRuntime() {
  vi.spyOn(useBootstrapStore(), 'startStoreBootstrap').mockResolvedValue()
  const editorRuntime = {
    install(app: VueApp) {
      const pinia = getActivePinia()
      if (pinia) startEditorRuntime(app, pinia)
    }
  }
  return render(App, {
    global: {
      plugins: [editorRuntime],
      stubs: { RouterView: probe('router-subtree') }
    }
  })
}

describe('startEditorRuntime', () => {
  afterEach(() => provideEditorTelemetryContext(undefined))

  it('gives the ask agent port to the dialog and page subtrees of the app it starts on', () => {
    const { unmount } = renderWithEditorRuntime()

    expect(screen.getByTestId('dialog-subtree')).toHaveTextContent('reached')
    expect(screen.getByTestId('router-subtree')).toHaveTextContent('reached')

    unmount()
  })

  it('supplies the workflow state to telemetry', () => {
    expect(readEditorTelemetryContext()).toBeUndefined()

    const { unmount } = renderWithEditorRuntime()

    expect(readEditorTelemetryContext()?.isActiveWorkflowModified()).toBe(
      false
    )

    unmount()
  })
})
