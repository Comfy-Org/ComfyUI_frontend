import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { MODEL_NODE_MAPPINGS } from '@/stores/modelNodeMappings'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { matchesWidgetName } from '@/utils/widgetBinding'

const LEGACY_MODEL_FOLDERS: Partial<Record<string, string>> = {
  unet: 'diffusion_models',
  clip: 'text_encoders',
  t2i_adapter: 'controlnet',
}

/** Helper class that defines how to construct a node from a model. */
export class ModelNodeProvider {
  /** The node definition to use for this model. */
  public nodeDef: ComfyNodeDefImpl

  /** The input name or pattern used to select the model widget. */
  public key: string | RegExp

  constructor(nodeDef: ComfyNodeDefImpl, key: string | RegExp) {
    this.nodeDef = nodeDef
    this.key = key
  }
}

/** Service for mapping model types (by folder name) to nodes. */
export const useModelToNodeStore = defineStore('modelToNode', () => {
  const modelToNodeMap = ref<Partial<Record<string, ModelNodeProvider[]>>>({})
  const nodeDefStore = useNodeDefStore()
  const isReady = computed(
    () => Object.keys(nodeDefStore.nodeDefsByName).length > 0,
  )
  let registeredNodeDefs: Record<string, ComfyNodeDefImpl> | undefined

  const registeredNodeTypes = computed<
    Partial<Record<string, string | RegExp>>
  >(() =>
    Object.fromEntries(
      Object.values(modelToNodeMap.value)
        .filter((providers) => providers !== undefined)
        .flat()
        .map((provider) => [provider.nodeDef.name, provider.key]),
    ),
  )

  /** Internal computed for efficient reverse lookup: nodeType -> category */
  const nodeTypeToCategory = computed(() => {
    const lookup: Record<string, string> = {}
    for (const [category, providers] of Object.entries(modelToNodeMap.value)) {
      if (!providers) continue
      for (const provider of providers) {
        // Only store the first category for each node type (matches current assetService behavior)
        if (!lookup[provider.nodeDef.name]) {
          lookup[provider.nodeDef.name] = category
        }
      }
    }
    return lookup
  })

  /** Get set of all registered node types for efficient lookup */
  function getRegisteredNodeTypes(): Partial<Record<string, string | RegExp>> {
    registerDefaults()
    return registeredNodeTypes.value
  }

  function isModelWidget(nodeType: string, widgetName: string): boolean {
    const key = getRegisteredNodeTypes()[nodeType]
    return key !== undefined && matchesWidgetName(widgetName, key)
  }

  /**
   * Get the category for a given node type.
   * Performs efficient O(1) lookup using cached reverse map.
   * @param nodeType The node type name to find the category for
   * @returns The category name, or undefined if not found
   */
  function getCategoryForNodeType(nodeType: string): string | undefined {
    registerDefaults()

    // Handle invalid input gracefully
    if (!nodeType || typeof nodeType !== 'string') {
      return undefined
    }

    return nodeTypeToCategory.value[nodeType]
  }

  function findProvidersAlongPath(
    segments: readonly string[],
  ): ModelNodeProvider[] | undefined {
    for (let i = segments.length; i >= 1; i--) {
      const path = segments.slice(0, i).join('/')
      const providers = modelToNodeMap.value[path]
      if (providers && providers.length > 0) return providers
    }

    return undefined
  }

  function findProvidersWithFallback(
    modelType: string,
  ): ModelNodeProvider[] | undefined {
    if (!modelType || typeof modelType !== 'string') {
      return undefined
    }

    const [folder, ...rest] = modelType.split('/')
    const mappedFolder = LEGACY_MODEL_FOLDERS[folder]
    return (
      findProvidersAlongPath([folder, ...rest]) ??
      (mappedFolder
        ? findProvidersAlongPath([mappedFolder, ...rest])
        : undefined)
    )
  }

  /**
   * Get the node provider for the given model type name.
   * Supports hierarchical lookups: if "parent/child" has no match, falls back to "parent".
   * @param modelType The name of the model type to get the node provider for.
   * @returns The node provider for the given model type name.
   */
  function getNodeProvider(modelType: unknown): ModelNodeProvider | undefined {
    if (typeof modelType !== 'string') return undefined
    registerDefaults()
    return findProvidersWithFallback(modelType)?.[0]
  }

  function hasNodeProvider(modelType: string): boolean {
    return findProvidersWithFallback(modelType)?.[0] !== undefined
  }

  /**
   * Get the list of all valid node providers for the given model type name.
   * Supports hierarchical lookups: if "parent/child" has no match, falls back to "parent".
   * @param modelType The name of the model type to get the node providers for.
   * @returns The list of all valid node providers for the given model type name.
   */
  function getAllNodeProviders(modelType: unknown): ModelNodeProvider[] {
    if (typeof modelType !== 'string') return []
    registerDefaults()
    return findProvidersWithFallback(modelType) ?? []
  }
  /**
   * Register a node provider for the given model type name.
   * @param modelType The name of the model type to register the node provider for.
   * @param nodeProvider The node provider to register.
   */
  function registerNodeProvider(
    modelType: string,
    nodeProvider:
      | ModelNodeProvider
      | { nodeDef: undefined; key: string | RegExp },
  ) {
    registerDefaults()
    if (!nodeProvider.nodeDef) return
    const providers = (modelToNodeMap.value[modelType] ??= [])
    providers.push(nodeProvider)
  }
  /**
   * Register a node provider for the given simple names.
   * @param modelType The name of the model type to register the node provider for.
   * @param nodeClass The node class name to register.
   * @param key The key to use for the node input.
   */
  function quickRegister(
    modelType: string,
    nodeClass: string,
    key: string | RegExp,
  ) {
    registerNodeProvider(
      modelType,
      new ModelNodeProvider(nodeDefStore.nodeDefsByName[nodeClass], key),
    )
  }

  function registerDefaults() {
    const { nodeDefsByName } = nodeDefStore
    if (
      nodeDefsByName === registeredNodeDefs ||
      Object.keys(nodeDefsByName).length === 0
    ) {
      return
    }
    registeredNodeDefs = nodeDefsByName

    for (const [modelType, nodeClass, key] of MODEL_NODE_MAPPINGS) {
      if (!Object.hasOwn(nodeDefsByName, nodeClass)) continue
      const nodeDef = nodeDefsByName[nodeClass]

      const providers = (modelToNodeMap.value[modelType] ??= [])
      const alreadyRegistered = providers.some(
        (provider) =>
          provider.nodeDef.name === nodeDef.name && provider.key === key,
      )
      if (!alreadyRegistered) {
        providers.push(new ModelNodeProvider(nodeDef, key))
      }
    }
  }

  return {
    modelToNodeMap,
    isReady,
    getRegisteredNodeTypes,
    isModelWidget,
    getCategoryForNodeType,
    getNodeProvider,
    hasNodeProvider,
    getAllNodeProviders,
    registerNodeProvider,
    quickRegister,
    registerDefaults,
  }
})
