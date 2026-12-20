import { afterEach, describe, expect, it } from 'vitest'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'

import { lineageWorkflowPath } from './lineageWorkflowPath'

const savedPath = 'workflows/portraits/headshot.json'

function savedWorkflow() {
  return new ComfyWorkflow({ path: savedPath, modified: 1, size: 10 })
}

describe('lineageWorkflowPath', () => {
  afterEach(clearProjectWorkflowMeta)

  it('reports the full saved path, prefix and subfolder included', () => {
    expect(lineageWorkflowPath(savedWorkflow())).toBe(savedPath)
  })

  it.for([
    {
      case: 'the tab was never saved',
      workflow: new ComfyWorkflow({
        path: 'workflows/Unsaved Workflow.json',
        modified: 0,
        size: -1,
      }),
    },
    { case: 'there is no workflow', workflow: undefined },
  ])('reports nothing when $case', ({ workflow }) => {
    expect(lineageWorkflowPath(workflow)).toBeUndefined()
  })

  it('reports nothing for a project workflow, which sends ids instead', () => {
    const workflow = savedWorkflow()
    setProjectWorkflowMeta(workflow.instanceId, {
      id: 'wf-1',
      projectId: 'project-1',
      latestVersion: 1,
    })
    expect(lineageWorkflowPath(workflow)).toBeUndefined()
  })
})
