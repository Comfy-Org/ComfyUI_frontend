import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { NodeSourceType } from '@/types/nodeSource'

const hoisted = vi.hoisted(() => ({
  mockNodeDefsByName: {} as Partial<Record<string, Record<string, unknown>>>,
  mockNodes: [] as Pick<LGraphNode, 'type' | 'isSubgraphNode'>[],
}))

function mockNode(
  type: string,
  isSubgraph = false,
): Pick<LGraphNode, 'type' | 'isSubgraphNode'> {
  return {
    type,
    isSubgraphNode: (() => isSubgraph) as LGraphNode['isSubgraphNode'],
  }
}

vi.mock(import('@comfyorg/litegraph/utils/graphTraversalUtil'), () => ({
  reduceAllNodes: vi.fn((_graph, reducer, initial) => {
    let result = initial
    for (const node of hoisted.mockNodes) {
      result = reducer(result, node)
    }
    return result
  }),
}))

vi.mock(import('@/scripts/app'))

import {
  getExecutionContext,
  getQueuedExecutionSnapshot,
} from './getExecutionContext'

beforeEach(() => {
  vi.mocked(useNodeDefStore().fromLGraphNode).mockImplementation(
    (node: Pick<LGraphNode, 'type'>) => {
      const nodeDef = hoisted.mockNodeDefsByName[node.type]
      return nodeDef
        ? fromPartial({
            nodeSource: { type: NodeSourceType.Unknown },
            ...nodeDef,
          })
        : null
    },
  )
})

beforeEach(() => {
  vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
    fromPartial({ sourceModule: 'default' }),
  )
  vi.mocked(useWorkflowTemplatesStore().getEnglishMetadata).mockImplementation(
    () => null,
  )
})

describe('getExecutionContext', () => {
  beforeEach(() => {
    hoisted.mockNodes.length = 0
    for (const key of Object.keys(hoisted.mockNodeDefsByName)) {
      delete hoisted.mockNodeDefsByName[key]
    }
  })

  it('returns has_toolkit_nodes false when no toolkit nodes are present', () => {
    hoisted.mockNodes.push(mockNode('KSampler'), mockNode('LoadImage'))
    hoisted.mockNodeDefsByName['KSampler'] = {
      name: 'KSampler',
      python_module: 'nodes',
    }
    hoisted.mockNodeDefsByName['LoadImage'] = {
      name: 'LoadImage',
      python_module: 'nodes',
    }

    const context = getExecutionContext()

    expect(context.has_toolkit_nodes).toBe(false)
    expect(context.toolkit_node_names).toEqual([])
    expect(context.toolkit_node_count).toBe(0)
  })

  it('detects individual toolkit nodes by type name', () => {
    hoisted.mockNodes.push(mockNode('Canny'), mockNode('KSampler'))
    hoisted.mockNodeDefsByName['Canny'] = {
      name: 'Canny',
      display_name: 'Canny',
    }
    hoisted.mockNodeDefsByName['KSampler'] = {
      name: 'KSampler',
      python_module: 'nodes',
    }

    const context = getExecutionContext()

    expect(context.has_toolkit_nodes).toBe(true)
    expect(context.toolkit_node_names).toEqual(['Canny'])
    expect(context.toolkit_node_count).toBe(1)
  })

  it('detects blueprint toolkit nodes via path', () => {
    const blueprintType = 'SubgraphBlueprint.Sharpen'
    hoisted.mockNodes.push(mockNode(blueprintType, true))
    hoisted.mockNodeDefsByName[blueprintType] = { name: blueprintType }

    const context = getExecutionContext()

    expect(context.has_toolkit_nodes).toBe(true)
    expect(context.toolkit_node_names).toEqual([blueprintType])
    expect(context.toolkit_node_count).toBe(1)
  })

  it('deduplicates toolkit_node_names when same type appears multiple times', () => {
    hoisted.mockNodes.push(mockNode('Canny'), mockNode('Canny'))
    hoisted.mockNodeDefsByName['Canny'] = {
      name: 'Canny',
      python_module: 'comfy_extras.nodes_canny',
    }

    const context = getExecutionContext()

    expect(context.toolkit_node_names).toEqual(['Canny'])
    expect(context.toolkit_node_count).toBe(2)
  })

  it('allows a node to appear in both api_node_names and toolkit_node_names', () => {
    hoisted.mockNodes.push(mockNode('RecraftRemoveBackgroundNode'))
    hoisted.mockNodeDefsByName['RecraftRemoveBackgroundNode'] = {
      name: 'RecraftRemoveBackgroundNode',
      python_module: 'comfy_extras.nodes_api',
      api_node: true,
    }

    const context = getExecutionContext()

    expect(context.has_api_nodes).toBe(true)
    expect(context.api_node_names).toEqual(['RecraftRemoveBackgroundNode'])
    expect(context.has_toolkit_nodes).toBe(true)
    expect(context.toolkit_node_names).toEqual(['RecraftRemoveBackgroundNode'])
  })

  it('uses node.type as tracking name when nodeDef is missing', () => {
    hoisted.mockNodes.push(mockNode('ImageCropV2'))

    const context = getExecutionContext()

    expect(context.has_toolkit_nodes).toBe(true)
    expect(context.toolkit_node_names).toEqual(['ImageCropV2'])
  })

  describe('template detection', () => {
    it('detects a regular template by name', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set(['flux-dev'])
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'flux-dev',
        fullFilename: 'flux-dev.json',
      })

      const context = getExecutionContext()

      expect(context.is_template).toBe(true)
      expect(context.workflow_name).toBe('flux-dev')
    })

    it('detects a template that came from the catalog', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set()
      useWorkflowTemplatesStore().rememberCatalogTemplates([
        {
          name: 'catalog-only',
          title: 'Catalog only',
          description: 'From the catalog',
          mediaType: 'image',
          mediaSubtype: 'webp',
          workflowUrl: '/api/v1/catalog/media/uid/1',
          workflowSha256: 'sha',
          thumbnailUrls: [],
          inputUrls: {},
          inputSha256: {},
          category: { key: 'foundation-image', title: 'Image' },
        },
      ])
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'catalog-only',
        fullFilename: 'catalog-only.json',
      })

      expect(getExecutionContext().is_template).toBe(true)
    })

    it('detects an app mode template whose name ends with .app', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set([
        'templates-qwen_multiangle.app',
      ])
      // getFilenameDetails strips ".app.json" as a compound extension, yielding
      // filename = "templates-qwen_multiangle" — the previous code would fail here.
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'templates-qwen_multiangle',
        fullFilename: 'templates-qwen_multiangle.app.json',
      })

      const context = getExecutionContext()

      expect(context.is_template).toBe(true)
      expect(context.workflow_name).toBe('templates-qwen_multiangle.app')
    })

    it('does not flag a non-template workflow as a template', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set(['flux-dev'])
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'my-custom-workflow',
        fullFilename: 'my-custom-workflow.json',
      })

      const context = getExecutionContext()

      expect(context.is_template).toBe(false)
      expect(context.is_app).toBe(false)
      expect(context.is_app_mode).toBe(false)
    })

    it('attaches is_app, is_app_mode, search_id, and search_session_id for search-opened templates', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set([
        'utility_upscaler.app',
      ])
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        fromPartial({ sourceModule: 'default', isApp: true }),
      )
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'utility_upscaler',
        fullFilename: 'utility_upscaler.app.json',
        initialMode: 'app',
        activeMode: 'app',
        searchId: 'search-uuid-123',
        searchSessionId: 'session-uuid-456',
      })

      const context = getExecutionContext()

      expect(context).toMatchObject({
        is_template: true,
        workflow_name: 'utility_upscaler.app',
        is_app: true,
        is_app_mode: true,
        search_id: 'search-uuid-123',
        search_session_id: 'session-uuid-456',
      })
    })

    it('tracks is_app=true with is_app_mode=false when user toggles an app template to graph mode', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set([
        'utility_upscaler.app',
      ])
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        fromPartial({ sourceModule: 'default', isApp: true }),
      )
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'utility_upscaler',
        fullFilename: 'utility_upscaler.app.json',
        initialMode: 'app',
        activeMode: 'graph',
        searchId: 'search-uuid-789',
      })

      const context = getExecutionContext()

      expect(context).toMatchObject({
        is_template: true,
        workflow_name: 'utility_upscaler.app',
        is_app: true,
        is_app_mode: false,
        search_id: 'search-uuid-789',
      })
    })

    it('omits search_id and search_session_id when active workflow is not search-attributed', () => {
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'unrelated-custom',
        fullFilename: 'unrelated-custom.json',
      })

      const cleared = getExecutionContext()
      expect(cleared.is_template).toBe(false)
      expect(cleared.workflow_name).toBe('unrelated-custom')
      expect(cleared).not.toHaveProperty('search_id')
      expect(cleared).not.toHaveProperty('search_session_id')
    })

    it('captures an immutable queued execution snapshot that survives activeWorkflow tab switches', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set(['flux-dev'])
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        fromPartial({ sourceModule: 'default', isApp: false }),
      )
      const searchTab = fromPartial<
        NonNullable<ReturnType<typeof useWorkflowStore>['activeWorkflow']>
      >({
        filename: 'flux-dev',
        fullFilename: 'flux-dev.json',
        initialMode: 'graph',
        searchId: 'search-tab-a',
        searchSessionId: 'session-tab-a',
      })
      useWorkflowStore().activeWorkflow = searchTab

      const snapshot = getQueuedExecutionSnapshot({
        workflow: searchTab,
        modeOverride: 'graph',
      })

      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'other-tab',
        fullFilename: 'other-tab.json',
      })

      expect(snapshot).toEqual({
        workflow_name: 'flux-dev',
        is_template: true,
        is_app: false,
        is_app_mode: false,
        search_id: 'search-tab-a',
        search_session_id: 'session-tab-a',
      })
      expect(getQueuedExecutionSnapshot()).toEqual({
        workflow_name: 'other-tab',
        is_template: false,
        is_app: false,
        is_app_mode: false,
      })
    })

    it('preserves is_template and canonical workflow_name for unpersisted display-titled template tabs', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set([
        'video_wan2_2_14B_t2v',
      ])
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        fromPartial({ sourceModule: 'default', isApp: false }),
      )
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'Wan 2.2 14B Text to Video',
        fullFilename: 'Wan 2.2 14B Text to Video.json',
        isPersisted: false,
        templateName: 'video_wan2_2_14B_t2v',
        searchId: 'search-saved-1',
        searchSessionId: 'session-saved-1',
      })

      expect(getExecutionContext()).toMatchObject({
        is_template: true,
        workflow_name: 'video_wan2_2_14B_t2v',
        search_id: 'search-saved-1',
        search_session_id: 'session-saved-1',
      })
      expect(getQueuedExecutionSnapshot()).toEqual({
        is_template: true,
        workflow_name: 'video_wan2_2_14B_t2v',
        is_app: false,
        is_app_mode: false,
        search_id: 'search-saved-1',
        search_session_id: 'session-saved-1',
      })
    })

    it('reports is_template as false when persisted under a custom filename while keeping search attribution', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set([
        'video_wan2_2_14B_t2v',
      ])
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        fromPartial({ sourceModule: 'default', isApp: false }),
      )
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'My Client Shot',
        fullFilename: 'My Client Shot.json',
        isPersisted: true,
        templateName: 'video_wan2_2_14B_t2v',
        searchId: 'search-custom-save-1',
        searchSessionId: 'session-custom-save-1',
      })

      const context = getExecutionContext()
      expect(context).toMatchObject({
        is_template: false,
        workflow_name: 'My Client Shot',
        is_app: false,
        is_app_mode: false,
        search_id: 'search-custom-save-1',
        search_session_id: 'session-custom-save-1',
      })
      expect(context.template_source).toBeUndefined()
      expect(getQueuedExecutionSnapshot()).toEqual({
        is_template: false,
        workflow_name: 'My Client Shot',
        is_app: false,
        is_app_mode: false,
        search_id: 'search-custom-save-1',
        search_session_id: 'session-custom-save-1',
      })
    })

    it('preserves is_template and canonical workflow_name for unpersisted CCC-only templates absent from local templates store', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set()
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        undefined,
      )
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'Wan 2.2 14B Text to Video',
        fullFilename: 'Wan 2.2 14B Text to Video.json',
        isPersisted: false,
        templateName: 'video_wan2_2_14B_t2v',
        searchId: 'search-ccc-only-1',
        searchSessionId: 'session-ccc-only-1',
      })

      const context = getExecutionContext()
      expect(context).toMatchObject({
        is_template: true,
        workflow_name: 'video_wan2_2_14B_t2v',
        is_app: false,
        is_app_mode: false,
        search_id: 'search-ccc-only-1',
        search_session_id: 'session-ccc-only-1',
      })
      expect(context.template_source).toBeUndefined()
    })

    it('preserves is_template for unpersisted CCC-only templates with searchId provenance without reporting user-authored filenames as canonical workflow_name', () => {
      useWorkflowTemplatesStore().knownTemplateNames = new Set()
      vi.mocked(useWorkflowTemplatesStore().getTemplateByName).mockReturnValue(
        undefined,
      )
      useWorkflowStore().activeWorkflow = fromPartial({
        filename: 'My Private Client Project',
        fullFilename: 'My Private Client Project.json',
        isPersisted: false,
        searchId: 'search-ccc-only-2',
      })

      const context = getExecutionContext()
      expect(context).toMatchObject({
        is_template: true,
        search_id: 'search-ccc-only-2',
      })
      expect(context.workflow_name).toBeUndefined()
    })
  })
})
