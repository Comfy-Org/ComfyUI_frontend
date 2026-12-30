import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import HelpCenterPopups from './HelpCenterPopups.vue'

vi.mock(import('@/renderer/core/canvas/useCanvasInteractions'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/composables/useHelpCenter'), () => ({
  useHelpCenter: () =>
    fromPartial({
      isHelpCenterVisible: ref(false),
      sidebarLocation: ref('left'),
    }),
}))

function resizeWindowTo(px: number): void {
  window.innerWidth = px
  window.dispatchEvent(new Event('resize'))
}

function renderPopups() {
  return render(HelpCenterPopups, {
    global: {
      plugins: [getActivePinia()!],
      stubs: {
        Teleport: true,
        HelpCenterMenuContent: true,
        WhatsNewPopup: {
          props: ['isVisible'],
          template: '<div v-if="isVisible">What’s New</div>',
        },
        ReleaseNotificationToast: {
          props: ['isVisible'],
          template: '<div>Release toast visible: {{ isVisible }}</div>',
        },
      },
    },
  })
}

it('hides update popups while the Agent panel floats over the canvas', async () => {
  resizeWindowTo(1920)
  const agentPanel = useAgentPanelStore()
  agentPanel.enabled = true
  agentPanel.open()
  renderPopups()
  expect(agentPanel.isOverlay).toBe(false)
  expect(screen.getByText('What’s New')).toBeVisible()

  resizeWindowTo(500)
  await nextTick()
  expect(agentPanel.isOverlay).toBe(true)
  expect(screen.getByText('Release toast visible: false')).toBeInTheDocument()
  expect(screen.queryByText('What’s New')).not.toBeInTheDocument()

  agentPanel.close('close_button')
  await nextTick()
  expect(screen.getByText('Release toast visible: true')).toBeInTheDocument()
  expect(screen.getByText('What’s New')).toBeVisible()
  resizeWindowTo(1920)
})

it('hides update popups while picking nodes and restores them afterwards', async () => {
  const canvas = useCanvasStore()
  renderPopups()
  expect(screen.getByText('Release toast visible: true')).toBeInTheDocument()
  expect(screen.getByText('What’s New')).toBeVisible()

  canvas.isPickingNodes = true
  await nextTick()
  expect(screen.getByText('Release toast visible: false')).toBeInTheDocument()
  expect(screen.queryByText('What’s New')).not.toBeInTheDocument()

  canvas.stopNodePicking()
  await nextTick()
  expect(screen.getByText('Release toast visible: true')).toBeInTheDocument()
  expect(screen.getByText('What’s New')).toBeVisible()
})
