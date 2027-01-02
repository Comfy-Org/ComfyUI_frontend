import { describe, expect, it } from 'vitest'

import {
  NodeSourceType,
  getNodeSource,
  isCustomNode,
  isEssentialNode,
} from '#/classifiers/nodeSource'
import type { NodeSource } from '#/classifiers/nodeSource'

describe('getNodeSource', () => {
  it('should return UNKNOWN_NODE_SOURCE when python_module is undefined', () => {
    const result = getNodeSource(undefined)
    expect(result).toEqual({
      type: NodeSourceType.Unknown,
      className: 'comfy-unknown',
      displayText: 'Unknown',
      badgeText: '?',
    })
  })

  it('should identify core nodes from nodes module', () => {
    const result = getNodeSource('nodes.some_module')
    expect(result).toEqual({
      type: NodeSourceType.Core,
      className: 'comfy-core',
      displayText: 'Comfy Core',
      badgeText: '🦊',
    })
  })

  it('should identify core nodes from comfy_extras module', () => {
    const result = getNodeSource('comfy_extras.some_module')
    expect(result).toEqual({
      type: NodeSourceType.Core,
      className: 'comfy-core',
      displayText: 'Comfy Core',
      badgeText: '🦊',
    })
  })

  it('should identify core nodes from comfy_api_nodes module', () => {
    const result = getNodeSource('comfy_api_nodes.some_module')
    expect(result).toEqual({
      type: NodeSourceType.Core,
      className: 'comfy-core',
      displayText: 'Comfy Core',
      badgeText: '🦊',
    })
  })

  it('should identify custom nodes and format their names', () => {
    const result = getNodeSource('custom_nodes.ComfyUI-Example')
    expect(result).toEqual({
      type: NodeSourceType.CustomNodes,
      className: 'comfy-custom-nodes',
      displayText: 'Example',
      badgeText: 'Example',
    })
  })

  it('should identify custom nodes with version and format their names', () => {
    const result = getNodeSource('custom_nodes.ComfyUI-Example@1.0.0')
    expect(result).toEqual({
      type: NodeSourceType.CustomNodes,
      className: 'comfy-custom-nodes',
      displayText: 'Example',
      badgeText: 'Example',
    })
  })

  it('should return empty badgeText for frontend_only custom nodes', () => {
    const result = getNodeSource('custom_nodes.frontend_only')
    expect(result).toEqual({
      type: NodeSourceType.CustomNodes,
      className: 'comfy-frontend-only',
      displayText: 'Frontend Only',
      badgeText: ''
    })
  })

  it('should return empty badgeText for version-suffixed frontend_only', () => {
    const result = getNodeSource('custom_nodes.frontend_only@1.0.0')
    expect(result).toEqual({
      type: NodeSourceType.CustomNodes,
      className: 'comfy-frontend-only',
      displayText: 'Frontend Only',
      badgeText: ''
    })
  })

  it('should return UNKNOWN_NODE_SOURCE for unrecognized modules', () => {
    const result = getNodeSource('unknown_module.something')
    expect(result).toEqual({
      type: NodeSourceType.Unknown,
      className: 'comfy-unknown',
      displayText: 'Unknown',
      badgeText: '?',
    })
  })

  describe('essentials nodes', () => {
    it('should identify essentials nodes when essentials_category is set', () => {
      const result = getNodeSource('nodes.some_module', 'Image')
      expect(result.type).toBe(NodeSourceType.Essentials)
      expect(result.className).toBe('comfy-essentials')
    })

    it('should identify essentials nodes from custom_nodes module', () => {
      const result = getNodeSource(
        'custom_nodes.ComfyUI-Example@1.0.0',
        'Video',
      )
      expect(result.type).toBe(NodeSourceType.Essentials)
      expect(result.className).toBe('comfy-essentials')
      expect(result.displayText).toBe('Example')
    })

    it('should not identify nodes without essentials_category as essentials', () => {
      const result = getNodeSource('nodes.some_module', undefined)
      expect(result.type).toBe(NodeSourceType.Core)
    })
  })

  describe('blueprint nodes', () => {
    it('should identify blueprint nodes', () => {
      const result = getNodeSource('blueprint.my_blueprint')
      expect(result).toEqual({
        type: NodeSourceType.Blueprint,
        className: 'blueprint',
        displayText: 'Blueprint',
        badgeText: 'bp',
      })
    })
  })
})

function makeNode(type: NodeSourceType): { nodeSource: NodeSource } {
  return {
    nodeSource: {
      type,
      className: '',
      displayText: '',
      badgeText: '',
    },
  }
}

describe('isEssentialNode', () => {
  it('returns true for Essentials nodes', () => {
    expect(isEssentialNode(makeNode(NodeSourceType.Essentials))).toBe(true)
  })

  it.for([
    NodeSourceType.Core,
    NodeSourceType.CustomNodes,
    NodeSourceType.Blueprint,
    NodeSourceType.Unknown,
  ])('returns false for %s nodes', (type) => {
    expect(isEssentialNode(makeNode(type))).toBe(false)
  })
})

describe('isCustomNode', () => {
  it('returns true for CustomNodes', () => {
    expect(isCustomNode(makeNode(NodeSourceType.CustomNodes))).toBe(true)
  })

  it.for([
    NodeSourceType.Core,
    NodeSourceType.Essentials,
    NodeSourceType.Unknown,
    NodeSourceType.Blueprint,
  ])('returns false for %s nodes', (type) => {
    expect(isCustomNode(makeNode(type))).toBe(false)
  })
})
