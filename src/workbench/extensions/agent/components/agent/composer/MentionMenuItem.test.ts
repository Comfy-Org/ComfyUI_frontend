import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { WorkflowReferenceOption } from '@/workbench/extensions/agent/types/workflowReference'

import MentionMenuItem from './MentionMenuItem.vue'

function renderWorkflow(workflow: WorkflowReferenceOption) {
  return render(MentionMenuItem, {
    props: {
      match: {
        kind: 'workflow',
        id: workflow.id ?? workflow.tabPath,
        label: workflow.name,
        workflow,
      },
      index: 0,
      active: false,
      disabled: false,
      duplicateNodeTitles: new Set<string>(),
    },
    global: { plugins: [i18n] },
  })
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061269487
describe('MentionMenuItem workflow rows', () => {
  it('marks a tab that has never been saved as unsaved', () => {
    renderWorkflow({ tabPath: 'workflows/Untitled.json', name: 'Untitled' })

    expect(screen.getByText('Unsaved')).toBeVisible()
  })

  it('does not call a saved copy unsaved while it awaits its own id', () => {
    renderWorkflow({
      tabPath: 'workflows/Portrait copy.json',
      name: 'Portrait copy',
      saved: true,
    })

    expect(screen.getByRole('menuitem')).toHaveTextContent(/^Portrait copy$/)
    expect(screen.queryByText('Unsaved')).toBeNull()
  })

  it('shows the folder of a saved copy that shares the source name', () => {
    renderWorkflow({
      tabPath: 'workflows/sub/Portrait.json',
      name: 'Portrait',
      saved: true,
      location: 'sub/Portrait.json',
    })

    expect(screen.getByText('sub/Portrait.json')).toBeVisible()
    expect(screen.queryByText('Unsaved')).toBeNull()
  })
})
