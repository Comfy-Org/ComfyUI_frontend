import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useSettingStore } from '@/platform/settings/settingStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'

import LiteGraphCanvasSplitterOverlay from '@/components/LiteGraphCanvasSplitterOverlay.vue'
vi.mock(import('firebase/auth'))

beforeEach(() => {
  useSettingStore().settingValues['Comfy.Sidebar.Location'] = 'left'
  usePropertiesPanelStore().isOpen = false
})

const slotStub = (testid: string) => `<div data-testid="${testid}" />`

function renderOverlay() {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages }
  })
  return render(LiteGraphCanvasSplitterOverlay, {
    global: {
      plugins: [i18n]
    },
    slots: {
      'agent-panel':
        '<template #agent-panel="{ dockSide }"><div data-testid="agent-dock" :data-dock-side="dockSide" /></template>',
      'graph-canvas-panel': slotStub('workspace-content'),
      'right-side-panel': slotStub('properties-content')
    }
  })
}

describe('the graph-side agent panel mount', () => {
  it('renders the agent-panel slot as a sibling of the workspace column, not a descendant', () => {
    renderOverlay()

    const dock = screen.getByTestId('agent-dock')
    const workspace = screen.getByTestId('workspace-content')

    expect(dock.contains(workspace)).toBe(false)
    expect(workspace.contains(dock)).toBe(false)

    // oxlint-disable-next-line testing-library/no-node-access
    const column = dock.previousElementSibling
    expect(column?.contains(workspace)).toBe(true)
  })

  it.for([
    { sidebarLocation: 'left', expectedDockSide: 'right' },
    { sidebarLocation: 'right', expectedDockSide: 'left' }
  ] as const)(
    'places the agent dock beside the canvas on the side of properties when sidebar is on the $sidebarLocation',
    ({ sidebarLocation, expectedDockSide }) => {
      useSettingStore().settingValues['Comfy.Sidebar.Location'] =
        sidebarLocation
      usePropertiesPanelStore().isOpen = true
      renderOverlay()

      const dock = screen.getByTestId('agent-dock')
      const workspace = screen.getByTestId('workspace-content')
      const properties = screen.getByTestId('properties-content')

      expect(dock).toHaveAttribute('data-dock-side', expectedDockSide)

      const workspaceRelation = workspace.compareDocumentPosition(dock)
      const propertiesRelation = properties.compareDocumentPosition(dock)
      if (sidebarLocation === 'left') {
        expect(
          workspaceRelation & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
        expect(
          propertiesRelation & Node.DOCUMENT_POSITION_PRECEDING
        ).toBeTruthy()
      } else {
        expect(
          workspaceRelation & Node.DOCUMENT_POSITION_PRECEDING
        ).toBeTruthy()
        expect(
          propertiesRelation & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
      }
    }
  )
})
