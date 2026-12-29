import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import SubgraphBreadcrumbItem from './SubgraphBreadcrumbItem.vue'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/platform/workflow/management/services/workflowService'))
vi.mock<unknown>(
  import('@/platform/workflow/management/composables/useWorkflowActionsMenu'),
  () => ({
    useWorkflowActionsMenu: () => ({ menuItems: [] }),
  }),
)
vi.mock<unknown>(import('@/scripts/appInstance'), () => ({
  useApp: () => ({ rootGraph: { nodes: [] } }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { breadcrumbsMenu: { blueprint: 'Blueprint' } } },
})

describe('SubgraphBreadcrumbItem', () => {
  it('preserves the workflow directory when renaming a subfolder workflow inline', async () => {
    const workflow = fromPartial<LoadedComfyWorkflow>({
      path: 'workflows/sub/foo.json',
      directory: 'workflows/sub',
      filename: 'foo',
      suffix: 'json',
      isPersisted: true,
      isTemporary: false,
    })
    useWorkflowStore().activeWorkflow = workflow

    render(SubgraphBreadcrumbItem, {
      props: {
        item: { key: 'root', label: 'foo' },
        isActive: true,
      },
      global: {
        plugins: [i18n],
      },
    })

    const trigger = screen.getByTestId('subgraph-breadcrumb-item-root')
    await userEvent.dblClick(trigger)
    const input = await screen.findByTestId('subgraph-breadcrumb-rename-input')
    await userEvent.clear(input)
    await userEvent.type(input, 'bar{Enter}')

    expect(useWorkflowService().renameWorkflow).toHaveBeenCalledWith(
      workflow,
      'workflows/sub/bar.json',
    )
  })
})
