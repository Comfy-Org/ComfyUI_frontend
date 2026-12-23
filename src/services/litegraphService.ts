import type { GraphOrSubgraph } from '@comfyorg/graph-model/entityRegistry'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type {
  ClipboardItems,
  ExportedSubgraphInstance,
  ISerialisableNodeInput,
  ISerialisableNodeOutput,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { GET_CONFIG } from '@comfyorg/graph-model/widgets'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type {
  ComfyNodeDef as ComfyNodeDefV1,
  InputSpec as InputSpecV1,
} from '@comfyorg/object-info-parser'
import {
  getInputSpecType,
  zDynamicGroupInputSpec,
} from '@comfyorg/object-info-parser'
import { transformInputSpecV2ToV1 } from '@comfyorg/object-info-parser/migration'
import type {
  ComfyNodeDef as ComfyNodeDefV2,
  InputSpec,
  OutputSpec,
} from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { pick, zip } from 'es-toolkit/compat'

import { downloadFile, openFileInNewTab } from '@/base/common/downloadUtil'
import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import { useSubgraphOperations } from '@/composables/graph/useSubgraphOperations'
import { useNodeAnimatedImage } from '@/composables/node/useNodeAnimatedImage'
import { useNodeCanvasImagePreview } from '@/composables/node/useNodeCanvasImagePreview'
import { useNodeImage, useNodeVideo } from '@/composables/node/useNodeImage'
import { insertItems } from '@/core/graph/clipboard/graphTransfer'
import { subgraphDefinitionCopyItems } from '@/core/graph/clipboard/subgraphDefinitionCopy'
import { workflowToClipboardItems } from '@/core/graph/clipboard/workflowToClipboardItems'
import { provideLitegraphService } from '@/core/graph/litegraphServiceAccess'
import {
  canHoldOutputName,
  convertOutputsToNamedLinks,
} from '@/core/graph/namedOutputs/namedOutputs'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import {
  addWidgetPromotionOptions,
  isPreviewPseudoWidget,
} from '@/core/graph/subgraph/promotionUtils'
import {
  applyDynamicInputs,
  bindPromotedDynamicInput,
  unbindPromotedDynamicInput,
} from '@/core/graph/widgets/dynamicWidgets'
import { resolveNodeDefSlotText, st, t } from '@/i18n'
import { getNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import {
  LGraphCanvas,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
  RenderShape,
  SubgraphNode,
  createBounds,
  inputAsSerializable,
  outputAsSerializable,
} from '@/lib/litegraph/src/litegraph'
import type {
  CreateNodeOptions,
  GraphAddOptions,
  IContextMenuValue,
  INodeInputSlot,
  LGraph,
  Subgraph,
} from '@/lib/litegraph/src/litegraph'
import {
  NODE_CREATION_GRAPH_FACTORY,
  nodeDefinition,
} from '@/lib/litegraph/src/nodeConstruction'
import type { NodeConstructionCapability } from '@/lib/litegraph/src/nodeConstruction'
import { overridePayload } from '@/lib/litegraph/src/ownedPayload'
import { toConcreteWidget } from '@/lib/litegraph/src/widgets/widgetMap'
import { useExtensionService } from '@/platform/extensions/services/extensionService'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { isProjectSwitching } from '@/platform/workspace/projects/projectSwitchState'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { selectedCanvasNodes } from '@/renderer/core/canvas/litegraph/selectionAdapter'
import { copyImageToClipboard } from '@/renderer/core/clipboard/mediaClipboard'
import { markNodeMenuCallback } from '@/renderer/extensions/graphContextMenu/nodeMenu'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { createPromotedMultilineWidget } from '@/renderer/extensions/vueNodes/widgets/utils/multilineTextarea'
import { useApp } from '@/scripts/appInstance'
import {
  clipspace,
  copyToClipspace,
  pasteFromClipspace,
} from '@/scripts/clipspace'
import { useDialogService } from '@/services/dialogService'
import { resolveSubgraphPseudoWidgetCache } from '@/services/subgraphPseudoWidgetCache'
import type { SubgraphPseudoWidgetCache } from '@/services/subgraphPseudoWidgetCache'
import { useExecutionStore } from '@/stores/executionStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import {
  getPreviewExposureHostLocator,
  usePreviewExposureStore,
} from '@/stores/previewExposureStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import { useWidgetStore } from '@/stores/widgetStore'
import { isBlueprintType } from '@/utils/blueprintUtils'
import { normalizeI18nKey } from '@/utils/formatUtil'
import { getImageFileUrl } from '@/utils/hdrFormatUtil'
import {
  isAnimatedOutput,
  isVideoNode,
  isVideoOutput,
  migrateWidgetsValues,
} from '@/utils/litegraphUtil'
import { getOrderedInputSpecs } from '@/workbench/utils/nodeDefOrderingUtil'

type GeneratedSubgraphNode = typeof LGraphNode & {
  new (input: SubgraphConstructionInput): SubgraphNode
}

interface SubgraphNodeRegistration {
  nodeDef: ComfyNodeDefImpl
  instanceData: ExportedSubgraphInstance
  generated?: GeneratedSubgraphNode
}

interface SubgraphConstructionInput {
  graph: GraphOrSubgraph
  subgraph: Subgraph
  registration: SubgraphNodeRegistration
  controller: AbortController
}

interface SubgraphConstructionContext {
  nodeType: typeof LGraphNode
  input: SubgraphConstructionInput
  consumed: boolean
}

const subgraphNodeRegistrations = new WeakMap<
  Subgraph,
  SubgraphNodeRegistration
>()
const missingSubgraphTargetReports = new WeakMap<LGraph, Set<string>>()
const MAX_MISSING_SUBGRAPH_TARGET_REPORTS_PER_GRAPH = 25
const subgraphConstructionContexts: SubgraphConstructionContext[] = []
const latestNodeRegistrations = new Map<string, symbol>()

const RESERVED_SLOT_KEYS = ['name', 'type', 'shape', 'localized_name']

function withDefinedSlots(
  node: LGraphNode,
  data: ISerialisedNode,
  inputDefs: Record<string, InputSpec>,
): ISerialisedNode {
  const inputByName = new Map<string, ISerialisableNodeInput>(
    data.inputs?.map((input) => [input.name, input]) ?? [],
  )
  const definedInputNames = new Set(node.inputs.map((input) => input.name))
  const definedInputs = node.inputs.map(
    (input, index): ISerialisableNodeInput => {
      const inputData = inputByName.get(input.name)
      return inputData
        ? {
            ...inputData,
            ...pick(input, RESERVED_SLOT_KEYS),
            ...('widget' in input && {
              widget: input.widget && { name: input.widget.name },
            }),
          }
        : {
            ...inputAsSerializable(input, node, index),
            ...(input.pos && { pos: [input.pos[0], input.pos[1]] }),
            link: null,
          }
    },
  )
  const extraInputs =
    data.inputs?.filter((input) => !definedInputNames.has(input.name)) ?? []

  const outputs = zip(node.outputs, data.outputs ?? []).map(
    ([output, outputData], index) => {
      if (!output) return outputData as ISerialisableNodeOutput
      return outputData
        ? { ...outputData, ...pick(output, RESERVED_SLOT_KEYS) }
        : outputAsSerializable(output, node, index)
    },
  )

  return overridePayload(data, {
    inputs: [...definedInputs, ...extraInputs],
    outputs,
    widgets_values: migrateWidgetsValues(
      inputDefs,
      node.widgets ?? [],
      data.widgets_values ?? [],
    ),
  })
}

function shouldReportMissingSubgraphTarget(
  rootGraph: LGraph,
  subgraphId: string,
): boolean {
  let reported = missingSubgraphTargetReports.get(rootGraph)
  if (!reported) {
    reported = new Set()
    missingSubgraphTargetReports.set(rootGraph, reported)
  }
  if (
    reported.has(subgraphId) ||
    reported.size >= MAX_MISSING_SUBGRAPH_TARGET_REPORTS_PER_GRAPH
  ) {
    return false
  }
  reported.add(subgraphId)
  return true
}

function reportMissingSubgraphTarget(rootGraph: LGraph, subgraphId: string) {
  if (!shouldReportMissingSubgraphTarget(rootGraph, subgraphId)) return
  reportError(
    new Error('Subgraph node type is missing from the target graph'),
    {
      errorType: 'failure_creating_subgraph_node_target_missing',
      surface: 'graph',
      context: { subgraphId, rootGraphId: rootGraph.id },
      sentryMode: 'once_per_page',
    },
  )
}

function subgraphNodeRegistration(
  subgraph: Subgraph,
): SubgraphNodeRegistration {
  const registered = subgraphNodeRegistrations.get(subgraph)
  if (registered) return registered

  const fallback: SubgraphNodeRegistration = {
    nodeDef: new ComfyNodeDefImpl({
      input: { required: {} },
      output: [],
      output_is_list: [],
      output_name: [],
      name: subgraph.id,
      display_name: subgraph.name,
      description: subgraph.description || `Subgraph node for ${subgraph.name}`,
      category: 'subgraph',
      output_node: false,
      python_module: 'nodes',
    }),
    instanceData: {
      id: -1,
      type: subgraph.id,
      pos: [0, 0],
      size: [100, 100],
      inputs: [],
      outputs: [],
      flags: {},
      order: 0,
      mode: 0,
    },
  }
  subgraphNodeRegistrations.set(subgraph, fallback)
  return fallback
}

export function getExtraOptionsForWidget(
  node: LGraphNode,
  widget: IBaseWidget,
) {
  const options: IContextMenuValue[] = []
  const input = node.inputs.find((inp) => inp.widget?.name === widget.name)

  if (input) {
    options.unshift({
      content: `${t('contextMenu.RenameWidget')}: ${widget.label ?? widget.name}`,
      callback: markNodeMenuCallback(async () => {
        const newLabel = await useDialogService().prompt({
          title: t('g.rename'),
          message: t('g.enterNewNamePrompt'),
          defaultValue: widget.label,
          placeholder: widget.name,
        })
        if (newLabel === null) return
        widget.label = newLabel || undefined
        input.label = newLabel || undefined
        widget.callback?.(widget.value)
        useCanvasStore().canvas?.setDirty(true)
      }, `widget:${node.graph?.id}:${node.id}:${widget.name}:rename`),
    })
  }

  const favoritedWidgetsStore = useFavoritedWidgetsStore()
  const isFavorited = favoritedWidgetsStore.isFavorited(node, widget.name)
  options.unshift({
    content: isFavorited
      ? `${t('contextMenu.UnfavoriteWidget')}: ${widget.label ?? widget.name}`
      : `${t('contextMenu.FavoriteWidget')}: ${widget.label ?? widget.name}`,
    callback: markNodeMenuCallback(() => {
      favoritedWidgetsStore.toggleFavorite(node, widget.name)
    }, `widget:${node.graph?.id}:${node.id}:${widget.name}:favorite`),
  })

  if (node.graph && !node.graph.isRootGraph) {
    addWidgetPromotionOptions(options, widget, node)
  }
  return options
}

function getMinSize(node: LGraphNode) {
  node._initialMinSize ??= { width: 1, height: 1 }
  return node._initialMinSize
}

/**
 * Service that augments litegraph with ComfyUI specific functionality.
 */
export const useLitegraphService = () => {
  const extensionService = useExtensionService()
  const widgetStore = useWidgetStore()
  const canvasStore = useCanvasStore()
  const { toggleSelectedNodesMode } = useSelectedLiteGraphItems()
  const subgraphPseudoWidgetCache = new WeakMap<
    SubgraphNode,
    SubgraphPseudoWidgetCache<LGraphNode, IBaseWidget>
  >()

  function invalidateSubgraphPseudoWidgetCache(node: SubgraphNode) {
    subgraphPseudoWidgetCache.delete(node)
  }

  function getPseudoWidgetPreviewTargets(node: SubgraphNode): LGraphNode[] {
    const hostLocator = getPreviewExposureHostLocator(node)
    if (!hostLocator) return []
    const promotions = usePreviewExposureStore().getExposuresAsPromotionShape(
      node.rootGraph.id,
      hostLocator,
    )
    const resolved = resolveSubgraphPseudoWidgetCache({
      cache: subgraphPseudoWidgetCache.get(node) ?? null,
      promotions,
      getNodeById: (nodeId) => node.subgraph.getNodeById(nodeId) ?? undefined,
      isPreviewPseudoWidget,
    })
    subgraphPseudoWidgetCache.set(node, resolved.cache)
    return resolved.nodes
  }

  /**
   * @internal The node definition name used to resolve the node's i18n text.
   */
  function nodeDefName(node: LGraphNode): string {
    return nodeDefinition(node)?.name ?? ''
  }
  /**
   * @internal Add input sockets to the node. (No widget)
   */
  function addInputSocket(node: LGraphNode, inputSpec: InputSpec) {
    const inputName = inputSpec.name
    const widgetConstructor = widgetStore.widgets.get(
      inputSpec.widgetType ?? inputSpec.type,
    )
    if (
      (widgetConstructor && !inputSpec.forceInput) ||
      applyDynamicInputs(node, inputSpec)
    )
      return

    node.addInput(inputName, inputSpec.type, {
      shape: inputSpec.isOptional ? RenderShape.HollowCircle : undefined,
      localized_name: resolveNodeDefSlotText(
        'name',
        nodeDefName(node),
        inputName,
        inputSpec.display_name,
        inputName,
      ),
    })
  }
  /**
   * @internal Setup stroke styles for the node under various conditions.
   */
  function setupStrokeStyles(node: LGraphNode) {
    node.strokeStyles['running'] = function (this: LGraphNode) {
      const nodeLocatorId = useWorkflowStore().nodeIdToNodeLocatorId(this.id)
      const state =
        useExecutionStore().nodeLocationProgressStates[nodeLocatorId]?.state
      if (state === 'running') {
        return { color: '#0f0', lineWidth: 3 }
      }
    }
    node.strokeStyles['dragOver'] = function (this: LGraphNode) {
      if (useApp().dragOverNode?.id == this.id) {
        return { color: 'dodgerblue' }
      }
    }
    node.strokeStyles['executionError'] = function (this: LGraphNode) {
      if (useApp().lastExecutionError?.node_id == this.id) {
        return { color: LiteGraph.NODE_ERROR_COLOUR, lineWidth: 3 }
      }
    }
  }

  /**
   * Utility function. Implemented for use with dynamic widgets
   */
  function addNodeInput(node: LGraphNode, inputSpec: InputSpec) {
    addInputSocket(node, inputSpec)
    addInputWidget(node, inputSpec, { dynamic: true })
  }

  function validateDynamicGroupWidgets(inputData: InputSpecV1, name: string) {
    const { template } = zDynamicGroupInputSpec.parse(inputData)[1]
    const fields = { ...template.required, ...template.optional }
    for (const [field, spec] of Object.entries(fields)) {
      if (
        !widgetStore.widgets.has(spec[1]?.widgetType ?? getInputSpecType(spec))
      )
        throw new TypeError(
          `DynamicGroup field '${name}.${field}' requires a registered widget`,
        )
    }
  }

  /**
   * @internal Add a widget to the node. For both primitive types and custom widgets
   * (unless `socketless`), an input socket is also added.
   */
  function addInputWidget(
    node: LGraphNode,
    inputSpec: InputSpec,
    { dynamic }: { dynamic?: boolean } = {},
  ) {
    const widgetInputSpec = { ...inputSpec }
    if (inputSpec.widgetType) {
      widgetInputSpec.type = inputSpec.widgetType
    }
    const inputName = inputSpec.name
    const resolveLabel = (fallback: string) =>
      resolveNodeDefSlotText(
        'name',
        nodeDefName(node),
        inputName,
        widgetInputSpec.display_name,
        fallback,
      )
    const widgetConstructor = widgetStore.widgets.get(widgetInputSpec.type)
    if (!widgetConstructor || inputSpec.forceInput) return

    const inputData = transformInputSpecV2ToV1(widgetInputSpec)
    if (widgetInputSpec.type === 'COMFY_DYNAMICGROUP_V3')
      validateDynamicGroupWidgets(inputData, inputName)
    const widgetsBefore = new Set(node.widgets ?? [])
    const result = widgetConstructor(node, inputName, inputData, useApp())
    const wrappedResult = result && !('type' in result) ? result : undefined
    const { minWidth = 1, minHeight = 1 } = wrappedResult ?? {}
    const returnedWidget = result && 'type' in result ? result : result?.widget
    if (returnedWidget) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- extension widgets may omit options at runtime
      returnedWidget.options ??= {}
    }
    const widget =
      (node.widgets ?? []).find(
        (candidate) =>
          candidate === returnedWidget ||
          (!widgetsBefore.has(candidate) &&
            (!returnedWidget || candidate.name === returnedWidget.name)),
      ) ?? (returnedWidget ? toConcreteWidget(returnedWidget, node) : undefined)
    if (!widget) return

    widget.label = resolveLabel(
      widget.label ?? widgetInputSpec.display_name ?? inputName,
    )
    Object.assign(widget.options, {
      advanced: inputSpec.advanced,
    })
    if (inputSpec.hidden !== undefined) widget.hidden = inputSpec.hidden
    if (dynamic) widget.tooltip = inputSpec.tooltip

    if (!widget.options.socketless) {
      const inputSpecV1 = transformInputSpecV2ToV1(widgetInputSpec)
      node.addInput(inputName, inputSpec.type, {
        shape: inputSpec.isOptional ? RenderShape.HollowCircle : undefined,
        localized_name: resolveLabel(inputName),
        widget: { name: inputName, [GET_CONFIG]: () => inputSpecV1 },
      })
    }
    const minSize = getMinSize(node)
    minSize.width = Math.max(minSize.width, minWidth)
    minSize.height = Math.max(minSize.height, minHeight)
  }

  /**
   * @internal Add inputs to the node.
   */
  function addInputs(node: LGraphNode, inputs: Record<string, InputSpec>) {
    const orderedInputSpecs = getOrderedInputSpecs(
      nodeDefinition(node) ?? {},
      inputs,
    )

    for (const inputSpec of orderedInputSpecs) {
      addInputSocket(node, inputSpec)
      addInputWidget(node, inputSpec)
    }
  }

  function addOutputs(node: LGraphNode, outputs: OutputSpec[]) {
    for (const output of outputs) {
      const { name, is_list } = output
      const type = output.type === 'COMFY_MATCHTYPE_V3' ? '*' : output.type
      const shapeOptions = is_list ? { shape: LiteGraph.GRID_SHAPE } : {}
      const defaultName =
        name === type ? st(`dataTypes.${normalizeI18nKey(type)}`, name) : name
      node.addOutput(name, type, {
        ...shapeOptions,
        localized_name: resolveNodeDefSlotText(
          'name',
          nodeDefName(node),
          output.index,
          defaultName,
        ),
      })
    }
  }

  /**
   * @internal Set the initial size of the node.
   */
  function setInitialSize(node: LGraphNode) {
    const s = node.computeSize()
    // Expand the width a little to fit widget values on screen.
    const pad =
      node.widgets?.length &&
      !useSettingStore().get('LiteGraph.Node.DefaultPadding')
    const minSize = getMinSize(node)
    s[0] = Math.max(minSize.width, s[0] + (pad ? 60 : 0))
    s[1] = Math.max(minSize.height, s[1])
    node.setSize(s)
  }

  function registerSubgraphNodeDef(
    nodeDefV1: ComfyNodeDefV1,
    subgraph: Subgraph,
    instanceData: ExportedSubgraphInstance,
  ) {
    const subgraphId = subgraph.id
    const nodeDef = new ComfyNodeDefImpl(nodeDefV1)
    const node = class ComfyNode extends SubgraphNode {
      static comfyClass: string
      static override title: string
      static override category: string
      static override nodeData: ComfyNodeDefV1 & ComfyNodeDefV2
      static override [NODE_CREATION_GRAPH_FACTORY]: NodeConstructionCapability =
        {
          prepare: ({
            registered,
            title,
            type,
            graph = useApp().rootGraphOrUndefined ?? subgraph.rootGraph,
          }) => {
            const ownedSubgraph = graph.rootGraph.subgraphs.get(subgraphId)
            if (!ownedSubgraph) {
              return {
                kind: 'refused',
                reason: 'missing-owned-definition',
                type,
                report: () =>
                  reportMissingSubgraphTarget(graph.rootGraph, subgraphId),
              }
            }
            const registration = subgraphNodeRegistration(ownedSubgraph)
            const input: SubgraphConstructionInput = {
              graph,
              subgraph: ownedSubgraph,
              registration,
              controller: new AbortController(),
            }
            return {
              kind: 'ready',
              isCurrent: () =>
                graph.rootGraph.subgraphs.get(subgraphId) === ownedSubgraph &&
                subgraphNodeRegistrations.get(ownedSubgraph) === registration,
              cancel: () => input.controller.abort(),
              construct: () => {
                if (registered === node) {
                  const Generated = registration.generated ?? node
                  return new Generated(input)
                }
                subgraphConstructionContexts.push({
                  nodeType: registered,
                  input,
                  consumed: false,
                })
                try {
                  return new registered(title)
                } finally {
                  subgraphConstructionContexts.pop()
                }
              },
            }
          },
          definitionFor: (instance) =>
            instance.isSubgraphNode()
              ? subgraphNodeRegistration(instance.subgraph).nodeDef
              : instance.constructor.nodeData,
        }

      constructor(titleOrInput?: string | SubgraphConstructionInput) {
        const pendingContext =
          typeof titleOrInput === 'object'
            ? undefined
            : subgraphConstructionContexts.at(-1)
        const constructionContext =
          pendingContext?.nodeType === new.target && !pendingContext.consumed
            ? pendingContext
            : undefined
        if (constructionContext) constructionContext.consumed = true
        const input =
          typeof titleOrInput === 'object'
            ? titleOrInput
            : constructionContext?.input
        const targetGraph =
          input?.graph ?? useApp().rootGraphOrUndefined ?? subgraph.rootGraph
        const ownedSubgraph =
          input?.subgraph ?? targetGraph.rootGraph.subgraphs.get(subgraphId)
        if (!ownedSubgraph) {
          reportMissingSubgraphTarget(targetGraph.rootGraph, subgraphId)
          throw new TypeError(
            'Subgraph node type is missing from the target graph',
          )
        }
        const registration =
          input?.registration ?? subgraphNodeRegistration(ownedSubgraph)
        const controller = input?.controller ?? new AbortController()
        super(
          targetGraph,
          ownedSubgraph,
          structuredClone(registration.instanceData),
          controller,
        )

        ownedSubgraph.events.addEventListener(
          'widget-promoted',
          () => {
            invalidateSubgraphPseudoWidgetCache(this)
          },
          { signal: controller.signal },
        )

        ownedSubgraph.events.addEventListener(
          'widget-demoted',
          () => {
            invalidateSubgraphPseudoWidgetCache(this)
          },
          { signal: controller.signal },
        )

        setupStrokeStyles(this)
        addInputs(this, registration.nodeDef.inputs)
        addOutputs(this, registration.nodeDef.outputs)
        setInitialSize(this)
        this.serialize_widgets = true
        extensionService.invokeNodeCreated(this)
      }

      protected override createPromotedHostWidget(
        input: INodeInputSlot,
        widgetId: WidgetId,
        sourceWidget: Readonly<IBaseWidget>,
      ): IBaseWidget | undefined {
        return createPromotedMultilineWidget({
          subgraphNode: this,
          input,
          widgetId,
          sourceWidget,
        })
      }

      protected override bindDynamicInput(
        input: INodeInputSlot,
        interiorNode: LGraphNode,
        interiorInput: INodeInputSlot,
      ): boolean {
        return bindPromotedDynamicInput(
          this,
          input,
          interiorNode,
          interiorInput,
        )
      }

      protected override unbindDynamicInput(input: INodeInputSlot): boolean {
        return unbindPromotedDynamicInput(this, input)
      }

      override configure(data: ISerialisedNode): void {
        super.configure(
          withDefinedSlots(
            this,
            data,
            subgraphNodeRegistration(this.subgraph).nodeDef.inputs,
          ),
        )
      }
    }

    addNodeContextMenuHandler(node)
    addDrawBackgroundHandler(node)
    addNodeKeyHandler(node)
    node.prototype.comfyClass = nodeDefV1.name
    node.comfyClass = nodeDefV1.name

    node.nodeData = nodeDef
    subgraphNodeRegistrations.set(subgraph, {
      nodeDef,
      instanceData: structuredClone(instanceData),
      generated: node,
    })
    LiteGraph.registerNodeType(subgraph.id, node)
    node.category = nodeDef.category
    node.skip_list = true
    node.title = nodeDef.display_name || nodeDef.name
  }

  async function registerNodeDef(nodeId: string, nodeDefV1: ComfyNodeDefV1) {
    const registration = Symbol(nodeId)
    latestNodeRegistrations.set(nodeId, registration)
    const node = class ComfyNode extends LGraphNode {
      static comfyClass: string
      static override title: string
      static override category: string
      static override nodeData: ComfyNodeDefV1 & ComfyNodeDefV2

      constructor(title: string) {
        super(title)
        setupStrokeStyles(this)
        addInputs(this, ComfyNode.nodeData.inputs)
        addOutputs(this, ComfyNode.nodeData.outputs)
        setInitialSize(this)
        this.serialize_widgets = true

        // Mark API Nodes yellow by default to distinguish with other nodes.
        if (ComfyNode.nodeData.api_node) {
          this.color = LGraphCanvas.node_colors.yellow.color
          this.bgcolor = LGraphCanvas.node_colors.yellow.bgcolor
        }

        extensionService.invokeNodeCreated(this)
      }

      /**
       * Configure the node from a serialized node. Keep 'name', 'type', 'shape',
       * and 'localized_name' information from the original node definition.
       */
      override configure(data: ISerialisedNode): void {
        super.configure(withDefinedSlots(this, data, ComfyNode.nodeData.inputs))
      }
    }

    addNodeContextMenuHandler(node)
    addDrawBackgroundHandler(node)
    addNodeKeyHandler(node)
    // Note: Some extensions expects node.comfyClass to be set in
    // `beforeRegisterNodeDef`.
    node.prototype.comfyClass = nodeDefV1.name
    node.comfyClass = nodeDefV1.name
    await extensionService.invokeExtensionsAsync(
      'beforeRegisterNodeDef',
      node,
      nodeDefV1, // Receives V1 NodeDef, and potentially make modifications to it
    )

    if (latestNodeRegistrations.get(nodeId) !== registration) return

    const nodeDef = new ComfyNodeDefImpl(nodeDefV1)
    node.nodeData = nodeDef
    LiteGraph.registerNodeType(nodeId, node)
    // Note: Do not following assignments before `LiteGraph.registerNodeType`
    // because `registerNodeType` will overwrite the assignments.
    node.category = nodeDef.category
    node.title = nodeDef.display_name || nodeDef.name

    // Set skip_list for dev-only nodes based on current DevMode setting
    // This ensures nodes registered after initial load respect the current setting
    if (nodeDef.dev_only) {
      const settingStore = useSettingStore()
      node.skip_list = !settingStore.get('Comfy.DevMode')
    }
  }

  function addNodeContextMenuHandler(node: typeof LGraphNode) {
    function getCopyImageOption(img: HTMLImageElement): IContextMenuValue[] {
      if (typeof window.ClipboardItem === 'undefined') return []
      return [
        {
          content: 'Copy Image',
          callback: () => copyImageToClipboard(img),
        },
      ]
    }

    node.prototype.getExtraMenuOptions = function (canvas, options) {
      if (getNodeMenuSource(canvas)) return []
      if (this.imgs) {
        let img
        if (this.imageIndex != null) {
          img = this.imgs[this.imageIndex]
        } else if (this.overIndex != null) {
          img = this.imgs[this.overIndex]
        }
        if (img) {
          options.unshift(
            {
              content: 'Open Image',
              callback: () => {
                const url = getImageFileUrl(img)
                void openFileInNewTab(url.toString())
              },
            },
            ...getCopyImageOption(img),
            {
              content: 'Save Image',
              callback: () => {
                const url = getImageFileUrl(img)
                const filename = new URLSearchParams(url.search).get('filename')
                downloadFile(
                  url.toString(),
                  filename ?? undefined,
                  'canvas_menu',
                )
              },
            },
          )
        }
      }

      options.push({
        content: 'Bypass',
        callback: () => {
          toggleSelectedNodesMode(LGraphEventMode.BYPASS)
          canvas.setDirty(true, true)
        },
      })

      const { graph } = canvas
      if (
        graph &&
        canHoldOutputName(this) &&
        this.outputs.some((output) => output.links?.length)
      ) {
        const selected = selectedCanvasNodes(canvas)
        options.push({
          content: t('contextMenu.Convert to Named Links'),
          callback: () => {
            convertOutputsToNamedLinks(
              canvas,
              graph,
              selected.includes(this) ? selected : [this],
            )
          },
        })
      }

      if (!clipspace.returnNode) {
        options.push({
          content: 'Copy (Clipspace)',
          callback: () => {
            copyToClipspace(this)
          },
        })

        if (clipspace.current != null) {
          options.push({
            content: 'Paste (Clipspace)',
            callback: () => {
              pasteFromClipspace(this)
            },
          })
        }
      }
      if (this instanceof SubgraphNode) {
        options.unshift(
          {
            content: 'Edit Subgraph Widgets',
            callback: () => {
              usePropertiesPanelStore().openPanel('subgraph')
            },
          },
          {
            content: 'Unpack Subgraph',
            callback: () => {
              const { unpackSubgraph } = useSubgraphOperations()
              unpackSubgraph()
            },
          },
        )
      }
      const [x, y] = canvas.graph_mouse
      const overWidget = this.getWidgetOnPos(x, y, true)
      if (overWidget)
        options.unshift(...getExtraOptionsForWidget(this, overWidget))
      return []
    }
  }
  function updatePreviews(node: LGraphNode, callback?: () => void) {
    try {
      unsafeUpdatePreviews.call(node, callback)
    } catch (error) {
      console.error('Error drawing node background', error)
    }
  }
  function unsafeUpdatePreviews(this: LGraphNode, callback?: () => void) {
    if (this.flags.collapsed) return

    const nodeOutputStore = useNodeOutputStore()
    const { showAnimatedPreview, removeAnimatedPreview } =
      useNodeAnimatedImage()
    const { showCanvasImagePreview, removeCanvasImagePreview } =
      useNodeCanvasImagePreview()

    const output = nodeOutputStore.getNodeOutputs(this)
    const preview = nodeOutputStore.getNodePreviews(this)

    const isNewOutput = output && this.images !== output.images
    const isNewPreview = preview && this.preview !== preview

    if (isNewPreview) this.preview = preview
    if (isNewOutput) this.images = output.images

    if (isNewOutput || isNewPreview) {
      this.animatedImages = isAnimatedOutput(output)

      const isVideo = isVideoOutput(output) || isVideoNode(this)
      if (isVideo) {
        useNodeVideo(this, callback).showPreview()
      } else {
        useNodeImage(this, callback).showPreview()
      }
    }

    // Nothing to do
    if (!this.imgs?.length) return

    if (this.animatedImages) {
      removeCanvasImagePreview(this)
      showAnimatedPreview(this)
    } else {
      removeAnimatedPreview(this)
      showCanvasImagePreview(this)
    }
  }

  function addDrawBackgroundHandler(node: typeof LGraphNode) {
    node.prototype.hideOutputImages = false
    node.prototype.setSizeForImage = function (this: LGraphNode) {
      console.warn(
        'node.setSizeForImage is deprecated. Now it has no effect. Please remove the call to it.',
      )
    }
    node.prototype.onDrawBackground = function () {
      updatePreviews(this)

      if (this instanceof SubgraphNode) {
        const parentGraph = this.graph
        for (const interiorNode of getPseudoWidgetPreviewTargets(this)) {
          updatePreviews(interiorNode, () => {
            parentGraph?.setDirtyCanvas(true)
          })
        }
      }
    }
  }

  function addNodeKeyHandler(node: typeof LGraphNode) {
    const origNodeOnKeyDown = node.prototype.onKeyDown

    node.prototype.onKeyDown = function (e) {
      const originalResult: unknown = origNodeOnKeyDown?.call(this, e)
      if (originalResult === false) {
        return false
      }

      if (this.flags.collapsed || !this.imgs || this.imageIndex === null) {
        return
      }

      let handled = false

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const imageIndex = this.imageIndex
        if (imageIndex === undefined) return
        if (e.key === 'ArrowLeft') {
          this.imageIndex = imageIndex - 1
        } else {
          this.imageIndex = imageIndex + 1
        }
        this.imageIndex %= this.imgs.length

        if (this.imageIndex < 0) {
          this.imageIndex = this.imgs.length + this.imageIndex
        }
        handled = true
      } else if (e.key === 'Escape') {
        this.imageIndex = null
        handled = true
      }

      if (handled) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return false
      }
    }
  }

  function getBlueprintItems(nodeType: string): ClipboardItems | null {
    const blueprint = useSubgraphStore().getBlueprint(nodeType)
    if (!blueprint) return null

    const rootNode =
      blueprint.nodes.length === 1 ? blueprint.nodes[0] : undefined
    const subgraphs = blueprint.definitions?.subgraphs
    if (!rootNode || !subgraphs?.some(({ id }) => id === rootNode.type)) {
      console.error(new Error('Cannot add invalid subgraph blueprint'))
      return null
    }

    return workflowToClipboardItems(blueprint)
  }

  function foreignSubgraphCopyItems(type: string): ClipboardItems | undefined {
    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph || rootGraph.subgraphs.has(type)) return undefined
    if (!(type in LiteGraph.registered_node_types)) return undefined
    const registered = LiteGraph.registered_node_types[type]
    if (!(registered.prototype instanceof SubgraphNode)) return undefined

    const owner = useWorkflowStore().openWorkflows.find((workflow) => {
      const definition = workflow.graph?.subgraphs.get(type)
      if (!definition) return false
      const generated = subgraphNodeRegistrations.get(definition)?.generated
      return (
        generated &&
        (generated === registered || registered.prototype instanceof generated)
      )
    })
    return subgraphDefinitionCopyItems({
      workflow: owner?.activeState,
      subgraphId: type,
      destination: rootGraph.subgraphs,
    })
  }

  type InsertSubgraphOptions = {
    items: ClipboardItems
    options: CreateNodeOptions
    addOptions?: GraphAddOptions
    finalizeNode?: (node: LGraphNode) => void
    insertFailure: [message: string, errorType: string]
    resolveFailure: [message: string, errorType: string]
  }

  function insertSubgraphItems({
    items,
    options,
    addOptions,
    finalizeNode,
    insertFailure,
    resolveFailure,
  }: InsertSubgraphOptions): LGraphNode | null {
    const canvas = canvasStore.getCanvas()
    let results: ReturnType<typeof insertItems>
    let cause: unknown
    try {
      results = insertItems(canvas, items, {
        position: options.pos,
        finalizeNode,
      })
    } catch (error) {
      cause = error
    }
    if (!results) {
      reportError(new Error(insertFailure[0], { cause }), {
        errorType: insertFailure[1],
        surface: 'graph',
      })
      return null
    }
    const node = results.nodes.values().next().value
    if (!node) {
      reportError(new Error(resolveFailure[0]), {
        errorType: resolveFailure[1],
        surface: 'graph',
      })
      return null
    }
    if (addOptions?.ghost) {
      node.flags.ghost = true
      canvas.graph?.trigger('node:property:changed', {
        nodeId: node.id,
        property: 'flags.ghost',
        oldValue: false,
        newValue: true,
      })
      canvas.startGhostPlacement(node, addOptions.dragEvent)
    }
    return node
  }

  function addNodeOnGraph(
    nodeDef: ComfyNodeDefV1 | ComfyNodeDefV2,
    options: CreateNodeOptions = {},
    addOptions?: GraphAddOptions,
  ): LGraphNode | null {
    if (isProjectSwitching()) return null
    options.pos ??= getCanvasCenter()

    if (isBlueprintType(nodeDef.name)) {
      const items = getBlueprintItems(nodeDef.name)
      if (!items) return null
      return insertSubgraphItems({
        items,
        options,
        addOptions,
        insertFailure: [
          'Failed to add subgraph blueprint',
          'failure_adding_subgraph_blueprint',
        ],
        resolveFailure: [
          'Subgraph blueprint was added, but failed to resolve a subgraph Node',
          'failure_resolving_added_subgraph_blueprint',
        ],
      })
    }

    const copyItems = foreignSubgraphCopyItems(nodeDef.name)
    if (copyItems) {
      return insertSubgraphItems({
        items: copyItems,
        options,
        finalizeNode: setInitialSize,
        addOptions,
        insertFailure: [
          'Failed to copy subgraph from another workflow',
          'failure_copying_foreign_subgraph',
        ],
        resolveFailure: [
          'Subgraph copy was added, but failed to resolve a subgraph Node',
          'failure_resolving_copied_foreign_subgraph',
        ],
      })
    }

    const graph =
      useWorkflowStore().activeSubgraph ?? useApp().rootGraphOrUndefined
    if (!graph) return null
    const node = LiteGraph.createNode(nodeDef.name, nodeDef.display_name, {
      ...options,
      targetGraph: graph,
    })
    if (!node) return null

    graph.add(node, addOptions)
    return node
  }

  function getCanvasCenter(): Point {
    if (!useApp().isGraphReady) return [0, 0]
    const visibleArea = useApp().canvas.ds.visible_area
    const [x, y, w, h] = visibleArea
    return [x + w / 2, y + h / 2]
  }

  function goToNode(nodeId: SerializedNodeId) {
    const parsedNodeId = parseNodeId(nodeId)
    if (!parsedNodeId) return
    const graphNode = useApp().canvas.graph?.getNodeById(parsedNodeId)
    if (!graphNode) return
    useApp().canvas.animateToBounds(graphNode.boundingRect)
  }

  function ensureBounds(nodes: LGraphNode[]) {
    for (const node of nodes) {
      if (!node.boundingRect.every((i) => i === 0)) continue
      node.updateArea()
    }
  }

  /**
   * Resets the canvas view to the default
   */
  function resetView() {
    const canvas = canvasStore.canvas
    if (!canvas) return

    canvas.ds.scale = 1
    canvas.ds.offset = [0, 0]
    canvas.setDirty(true, true)
  }

  function fitView() {
    const canvas = canvasStore.getCanvas()
    const nodes = canvas.graph?.nodes
    if (!nodes) return
    ensureBounds(nodes)
    const bounds = createBounds(nodes)
    if (!bounds) return

    canvas.ds.fitToBounds(bounds, {
      viewport: visibleCanvasViewport(canvas),
    })
    canvas.setDirty(true, true)
  }

  return {
    registerNodeDef,
    registerSubgraphNodeDef,
    addNodeOnGraph,
    addNodeInput,
    getCanvasCenter,
    getExtraOptionsForWidget,
    goToNode,
    resetView,
    fitView,
    updatePreviews,
  }
}

provideLitegraphService(useLitegraphService)
