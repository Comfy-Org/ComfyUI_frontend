import type { GlobalSubgraphData } from '@comfyorg/api-client/ComfyApi'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type { NodeError, UserDataFullInfo } from '@comfyorg/api-client/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type {
  ComfyNode,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import type {
  ComfyNodeDef as ComfyNodeDefV1,
  InputSpec,
} from '@comfyorg/object-info-parser'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { reportError } from '@comfyorg/telemetry/reportError'
import { partition } from 'es-toolkit'
import { defineStore } from 'pinia'
import { toRaw } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { serializeItems } from '@/core/graph/clipboard/graphTransfer'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { t } from '@/i18n'
import { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { HIDDEN_INPUTS_PROPERTY } from '@/lib/litegraph/src/subgraph/hiddenInputsProperty'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type {
  UserFile,
  UserFileSaveOptions,
} from '@/platform/workflow/management/stores/userFile'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { projectWorkflowDraftKey } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useDialogService } from '@/services/dialogService'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { BLUEPRINT_TYPE_PREFIX } from '@/utils/blueprintUtils'

interface HasProperties {
  properties?: object
}

function withoutHiddenInputs<T extends HasProperties>(node: T): T {
  if (!node.properties || !(HIDDEN_INPUTS_PROPERTY in node.properties))
    return node
  const { [HIDDEN_INPUTS_PROPERTY]: _hidden, ...properties } = node.properties
  return { ...node, properties }
}

interface BlueprintDefinition {
  nodes?: (HasProperties & { id?: unknown })[]
  definitions?: { subgraphs?: BlueprintDefinition[] }
}

function toPublishedDefinition<T extends BlueprintDefinition>(
  definition: T,
): T {
  const copy = {
    ...definition,
    nodes: definition.nodes?.map(withoutHiddenInputs),
  }
  if (definition.definitions) {
    copy.definitions = {
      ...definition.definitions,
      subgraphs: definition.definitions.subgraphs?.map(toPublishedDefinition),
    }
  }
  return copy
}

function toPublishedState(state: ComfyWorkflowJSON): ComfyWorkflowJSON {
  return {
    ...state,
    nodes: state.nodes.map(withoutHiddenInputs),
    definitions: state.definitions && {
      ...state.definitions,
      subgraphs: state.definitions.subgraphs.map(toPublishedDefinition),
    },
  } as ComfyWorkflowJSON
}

function restoreNodeHiddenInputs<T extends HasProperties & { id?: unknown }>(
  nodes: T[] | undefined,
  liveNodes: T[] | undefined,
) {
  return nodes?.map((node) => {
    const hidden = (
      liveNodes?.find((n) => n.id === node.id)?.properties as
        | Record<string, unknown>
        | undefined
    )?.[HIDDEN_INPUTS_PROPERTY]
    if (hidden === undefined) return node
    return {
      ...node,
      properties: { ...node.properties, [HIDDEN_INPUTS_PROPERTY]: hidden },
    }
  })
}

function withLiveHiddenInputs(
  published: ComfyWorkflowJSON,
  live: ComfyWorkflowJSON,
): ComfyWorkflowJSON {
  function restoreDefinition<T extends BlueprintDefinition>(
    definition: T,
    source?: BlueprintDefinition,
  ): T {
    const copy = {
      ...definition,
      nodes: restoreNodeHiddenInputs(definition.nodes, source?.nodes),
    }
    if (definition.definitions) {
      copy.definitions = {
        ...definition.definitions,
        subgraphs: definition.definitions.subgraphs?.map((child, index) =>
          restoreDefinition(child, source?.definitions?.subgraphs?.[index]),
        ),
      }
    }
    return copy
  }
  return restoreDefinition(published, live)
}

async function confirmOverwrite(name: string): Promise<boolean | null> {
  return await useDialogService().confirm({
    title: t('subgraphStore.overwriteBlueprintTitle'),
    type: 'overwriteBlueprint',
    message: t('subgraphStore.overwriteBlueprint'),
    itemList: [name],
  })
}

const BLUEPRINT_PUBLISH_INTERVAL_MS = 250

interface LoadedBlueprint {
  name: string
  workflow: LoadedComfyWorkflow
  nodeDef: ComfyNodeDefImpl
}

export const useSubgraphStore = defineStore('subgraph', () => {
  class SubgraphBlueprint extends ComfyWorkflow {
    static override readonly basePath = 'subgraphs/'
    override readonly tintCanvasBg = '#22227740'

    hasPromptedSave: boolean = false

    constructor(
      options: { path: string; modified: number; size: number },
      confirmFirstSave: boolean = false,
    ) {
      super(options)
      this.hasPromptedSave = !confirmFirstSave
    }

    validateSubgraph() {
      if (!this.activeState?.definitions)
        throw new Error(
          'The root graph of a subgraph blueprint must consist of only a single subgraph node',
        )
      const { subgraphs } = this.activeState.definitions
      const { nodes } = this.activeState
      //Instanceof doesn't function as nodes are serialized
      function isSubgraphNode(node: ComfyNode) {
        return subgraphs.some((s) => s.id === node.type)
      }
      if (nodes.length == 1 && isSubgraphNode(nodes[0])) return
      const errors: Record<SerializedNodeId, NodeError> = {}
      //mark errors for all but first subgraph node
      let firstSubgraphFound = false
      for (let i = 0; i < nodes.length; i++) {
        if (!firstSubgraphFound && isSubgraphNode(nodes[i])) {
          firstSubgraphFound = true
          continue
        }
        errors[nodes[i].id] = {
          errors: [],
          class_type: nodes[i].type,
          dependent_outputs: [],
        }
      }
      if (this.graph)
        useExecutionErrorStore().recordNodeErrors(
          toRootGraphId(this.graph.id),
          errors,
        )
      useCanvasStore().getCanvas().draw(true, true)
      throw new Error(
        'The root graph of a subgraph blueprint must consist of only a single subgraph node',
      )
    }

    override get insertionState(): ComfyWorkflowJSON | null {
      const state = super.insertionState
      return state && toPublishedState(toRaw(state))
    }

    private rebaseOntoLiveState(live: ComfyWorkflowJSON | undefined): void {
      const tracker = this.changeTracker
      if (!live || !tracker?.activeState || this.isModified) return
      tracker.initialState = withLiveHiddenInputs(tracker.initialState, live)
      tracker.activeState = withLiveHiddenInputs(tracker.activeState, live)
    }

    private persistingWithoutHiddenInputs<T>(
      persist: () => Promise<T>,
    ): Promise<T> {
      const tracker = this.changeTracker
      const state = tracker?.activeState
      const drafts = useWorkflowDraftStoreV2()
      const draftScope = drafts.getScope()
      if (!tracker || !state) return persist()
      tracker.activeState = toPublishedState(state)
      const persisted = persist()
      tracker.activeState = state
      return persisted.then((result) => {
        if (
          this.changeTracker === tracker &&
          tracker.activeState === state &&
          drafts.getScope() === draftScope
        ) {
          this.isModified = !ChangeTracker.graphEqual(
            tracker.initialState,
            JSON.parse(JSON.stringify(toPublishedState(state))),
          )
          if (!this.isModified)
            drafts.removeDraft(projectWorkflowDraftKey(this))
        }
        return result
      })
    }

    override async save(
      options?: Pick<UserFileSaveOptions, 'overwrite'>,
    ): Promise<UserFile> {
      this.validateSubgraph()
      if (
        !this.hasPromptedSave &&
        useSettingStore().get('Comfy.Workflow.WarnBlueprintOverwrite')
      ) {
        if (!(await confirmOverwrite(this.filename))) return this
        this.hasPromptedSave = true
      }
      return await this.persistAndRegister(() => super.save(options))
    }

    private persistAndRegister(
      persist: () => Promise<UserFile>,
    ): Promise<UserFile> {
      return holdingStagedLoads(this.filename, async () => {
        this.extractMetadataToWorkflowExtra()
        const live = this.changeTracker?.activeState
        const persisted = await this.persistingWithoutHiddenInputs(persist)
        revisionByName.set(this.filename, ++latestRevision)
        registerNodeDef(await this.load({ force: true }), {
          category: 'Subgraph Blueprints/User',
        })
        this.rebaseOntoLiveState(live)
        return persisted
      })
    }

    override async delete(): Promise<void> {
      const name = this.filename
      await holdingStagedLoads(name, async () => {
        await super.delete()
        revisionByName.set(name, ++latestRevision)
      })
    }

    /**
     * Moves all properties (except workflowRendererVersion) from subgraph.extra
     * to workflow.extra, then removes from subgraph.extra to avoid duplication.
     */
    private extractMetadataToWorkflowExtra(): void {
      if (!this.activeState) return
      const subgraph = this.activeState.definitions?.subgraphs[0]
      if (!subgraph?.extra) return

      const sgExtra = subgraph.extra as Record<string, unknown>
      const workflowExtra = (this.activeState.extra ??= {}) as Record<
        string,
        unknown
      >

      for (const key of Object.keys(sgExtra)) {
        if (key === 'workflowRendererVersion') continue
        workflowExtra[key] = sgExtra[key]
        delete sgExtra[key]
      }
    }

    override async saveAs(path: string) {
      this.validateSubgraph()
      this.hasPromptedSave = true
      return await this.persistAndRegister(() => super.saveAs(path))
    }
    override async load({ force = false }: { force?: boolean } = {}): Promise<
      this & LoadedComfyWorkflow
    > {
      if (!force && this.isLoaded) return await super.load({ force })
      const loaded = await super.load({ force })
      const st = loaded.activeState
      const sg = (st.definitions?.subgraphs ?? []).find(
        (sg) => sg.id == st.nodes[0].type,
      )
      if (!sg)
        throw new Error(
          'Loaded subgraph blueprint does not contain valid subgraph',
        )
      sg.name = st.nodes[0].title = this.filename

      // Copy blueprint metadata from workflow extra to subgraph extra
      // so it's available when editing via canvas.subgraph.extra
      if (st.extra) {
        const sgExtra = (sg.extra ??= {}) as Record<string, unknown>
        for (const [key, value] of Object.entries(st.extra)) {
          if (key === 'workflowRendererVersion') continue
          sgExtra[key] = value
        }
      }

      return loaded
    }
    override readonly saveNamePrompt = {
      title: 'subgraphStore.saveBlueprint',
      message: 'subgraphStore.blueprintNamePrompt',
    }
    override unload(): void {
      //Skip unloading. Even if a workflow is closed after editing,
      //it must remain loaded in order to be added to the graph
    }
  }
  const subgraphCache: Record<string, LoadedComfyWorkflow> = {}
  const nodeDefStore = useNodeDefStore()
  const canvasStore = useCanvasStore()
  const revisionByName = new Map<string, number>()
  let latestRevision = 0
  const mutationsInFlight = new Set<{ name: string }>()

  async function holdingStagedLoads<T>(
    name: string,
    mutate: () => Promise<T>,
  ): Promise<T> {
    const mutation = { name }
    mutationsInFlight.add(mutation)
    try {
      return await mutate()
    } finally {
      mutationsInFlight.delete(mutation)
    }
  }

  function isMutating({ name }: LoadedBlueprint) {
    return [...mutationsInFlight].some((mutation) => mutation.name === name)
  }

  function commitBlueprint(
    { name, workflow, nodeDef }: LoadedBlueprint,
    revision: number,
  ) {
    revisionByName.set(name, revision)
    subgraphCache[name] = workflow
    nodeDefStore.registerBlueprintNodeDef(nodeDef)
  }

  function createCoalescedPublisher() {
    const fetchRevision = ++latestRevision
    let staged: LoadedBlueprint[] = []
    let publishTimer: ReturnType<typeof setTimeout> | undefined

    function isSuperseded({ name }: LoadedBlueprint) {
      return (revisionByName.get(name) ?? 0) > fetchRevision
    }
    function schedulePublish() {
      publishTimer ??= setTimeout(publishStaged, BLUEPRINT_PUBLISH_INTERVAL_MS)
    }
    function publishStaged() {
      clearTimeout(publishTimer)
      publishTimer = undefined
      const [held, ready] = partition(
        staged.filter((blueprint) => !isSuperseded(blueprint)),
        isMutating,
      )
      staged = held
      if (held.length > 0) schedulePublish()
      for (const blueprint of ready) {
        useWorkflowStore().attachWorkflow(blueprint.workflow)
        commitBlueprint(blueprint, fetchRevision)
      }
    }
    function stage(blueprint: LoadedBlueprint) {
      staged.push(blueprint)
      schedulePublish()
    }
    return { stage, publishStaged }
  }

  async function fetchSubgraphs() {
    const { stage, publishStaged } = createCoalescedPublisher()
    async function loadBlueprint(options: {
      path: string
      modified: number
      size: number
    }): Promise<void> {
      options.path = SubgraphBlueprint.basePath + options.path
      const bp = await new SubgraphBlueprint(options, true).load()
      stage({
        name: bp.filename,
        workflow: bp,
        nodeDef: buildNodeDef(bp, { category: 'Subgraph Blueprints/User' }),
      })
    }
    async function loadInstalledBlueprints() {
      async function loadGlobalBlueprint([k, v]: [string, GlobalSubgraphData]) {
        const data = await v.data
        if (typeof data !== 'string' || data.trim().length === 0) {
          throw new Error(
            `Global blueprint '${v.name}' (${k}) returned empty content`,
          )
        }
        const path = SubgraphBlueprint.basePath + v.name + '.json'
        const blueprint = new SubgraphBlueprint({
          path,
          modified: Date.now(),
          size: -1,
        })
        blueprint.originalContent = blueprint.content = data
        blueprint.filename = v.name
        const loaded = await blueprint.load()
        const category = v.info.category
          ? `Subgraph Blueprints/${v.info.category}`
          : undefined
        stage({
          name: k,
          workflow: loaded,
          nodeDef: buildNodeDef(
            loaded,
            {
              display_name: v.name,
              ...(category && { category }),
              ...(v.essentials_category && {
                essentials_category: v.essentials_category,
              }),
              search_aliases: v.info.search_aliases,
              isGlobal: true,
            },
            k,
          ),
        })
      }
      const subgraphs = await api.getGlobalSubgraphs()
      const currentDistribution: TemplateIncludeOnDistributionEnum = isCloud
        ? TemplateIncludeOnDistributionEnum.Cloud
        : isDesktop
          ? TemplateIncludeOnDistributionEnum.Desktop
          : TemplateIncludeOnDistributionEnum.Local
      const filteredEntries = Object.entries(subgraphs).filter(([, v]) => {
        if (!isCloud && (v.info.requiresCustomNodes?.length ?? 0) > 0)
          return false
        if (
          (v.info.includeOnDistributions?.length ?? 0) > 0 &&
          !v.info.includeOnDistributions!.includes(currentDistribution)
        )
          return false
        return true
      })
      return Promise.allSettled(filteredEntries.map(loadGlobalBlueprint))
    }

    function isLoadableUserBlueprint(file: UserDataFullInfo) {
      if (!file.path.endsWith('.json')) return false
      if (file.size !== 0) return true
      console.warn('Skipping empty subgraph blueprint', file.path)
      return false
    }
    async function loadUserBlueprints() {
      const userSubs = (
        await api.listUserDataFullInfo(SubgraphBlueprint.basePath)
      ).filter(isLoadableUserBlueprint)
      return Promise.allSettled(userSubs.map(loadBlueprint))
    }

    const results = await Promise.allSettled([
      loadInstalledBlueprints(),
      loadUserBlueprints(),
    ])
    publishStaged()
    const settled = results.flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [result],
    )

    const errors = settled.filter((i) => 'reason' in i).map((i) => i.reason)
    errors.forEach((e) => console.error('Failed to load subgraph blueprint', e))
    if (errors.length > 0) {
      useToast().error(t('subgraphStore.loadFailure'), {
        description:
          errors.length > 3
            ? `x${errors.length}`
            : errors
                .map((e) => getErrorMessage(e) ?? t('g.unknownError'))
                .join(', '),
      })
    }
  }
  function registerNodeDef(
    workflow: LoadedComfyWorkflow,
    overrides: Partial<ComfyNodeDefV1>,
  ) {
    commitBlueprint(
      {
        name: workflow.filename,
        workflow,
        nodeDef: buildNodeDef(workflow, overrides),
      },
      ++latestRevision,
    )
  }
  function buildNodeDef(
    workflow: LoadedComfyWorkflow,
    overrides: Partial<ComfyNodeDefV1>,
    name: string = workflow.filename,
  ): ComfyNodeDefImpl {
    const subgraphNode = workflow.changeTracker.initialState.nodes[0]
    subgraphNode.inputs ??= []
    subgraphNode.outputs ??= []
    const inputs = Object.fromEntries(
      subgraphNode.inputs.map((i) => [
        i.name,
        [`${i.type}`, undefined] satisfies InputSpec,
      ]),
    )
    const workflowExtra = workflow.initialState.extra
    const description =
      workflowExtra?.BlueprintDescription ??
      workflow.initialState.definitions?.subgraphs[0].description ??
      'User generated subgraph blueprint'
    const search_aliases = workflowExtra?.BlueprintSearchAliases
    const subgraphDefCategory =
      workflow.initialState.definitions?.subgraphs[0]?.category
    const subgraphDefEssentialsCategory =
      workflow.initialState.definitions?.subgraphs[0]?.essentials_category
    const category = subgraphDefCategory
      ? `Subgraph Blueprints/${subgraphDefCategory}`
      : 'Subgraph Blueprints'
    const nodedefv1: ComfyNodeDefV1 = {
      input: { required: inputs },
      output: subgraphNode.outputs.map((o) => `${o.type}`),
      output_name: subgraphNode.outputs.map((o) => o.name),
      name: BLUEPRINT_TYPE_PREFIX + name,
      display_name: name,
      description,
      category,
      output_node: false,
      python_module: 'blueprint',
      search_aliases,
      essentials_category: subgraphDefEssentialsCategory,
      ...overrides,
    }
    return new ComfyNodeDefImpl(nodedefv1, { validateInputs: true })
  }
  async function publishSubgraph(providedName?: string) {
    const canvas = canvasStore.getCanvas()
    const subgraphNode = [...canvas.selectedItems][0]
    if (
      canvas.selectedItems.size !== 1 ||
      !(subgraphNode instanceof SubgraphNode)
    )
      throw new TypeError('Must have single SubgraphNode selected to publish')

    const { nodes = [], subgraphs = [] } = serializeItems(canvas, [
      subgraphNode,
    ])
    if (nodes.length != 1) {
      throw new TypeError('Must have single SubgraphNode selected to publish')
    }

    const workflowData = {
      revision: 0,
      last_node_id: subgraphNode.id,
      last_link_id: 0,
      nodes: nodes.map(withoutHiddenInputs),
      links: [] as never[],
      version: 0.4,
      definitions: { subgraphs: subgraphs.map(toPublishedDefinition) },
    }
    const name =
      providedName ??
      (await useDialogService().prompt({
        title: t('subgraphStore.saveBlueprint'),
        message: t('subgraphStore.blueprintNamePrompt'),
        defaultValue: subgraphNode.title,
      }))
    if (!name) return
    const savedBlueprints = await api
      .listUserDataFullInfo(SubgraphBlueprint.basePath)
      .catch((error: unknown) => {
        reportError(error, {
          errorType: 'error_checking_blueprint_overwrite',
          surface: 'graph',
        })
        useToast().error(t('subgraphStore.loadFailure'), {
          description: getErrorMessage(error) ?? t('g.unknownError'),
        })
      })
    if (!savedBlueprints) return
    if (
      savedBlueprints.some((file) => file.path === `${name}.json`) &&
      !(await confirmOverwrite(name))
    )
      return

    const path = SubgraphBlueprint.basePath + name + '.json'
    const workflow = new SubgraphBlueprint({
      path,
      size: -1,
      modified: Date.now(),
    })
    workflow.originalContent = JSON.stringify(workflowData, null, 2)
    const loadedWorkflow = await workflow.load()
    workflow.size = 1
    await workflow.save()
    useWorkflowStore().attachWorkflow(loadedWorkflow)
    useToast().success(t('subgraphStore.publishSuccess'), {
      description: t('subgraphStore.publishSuccessMessage'),
      duration: 4000,
    })
  }
  async function editBlueprint(nodeType: string) {
    const name = nodeType.slice(BLUEPRINT_TYPE_PREFIX.length)
    if (!(name in subgraphCache))
      //As loading is blocked on in startup, this can likely be changed to invalid type
      throw new Error('not yet loaded')
    useWorkflowStore().attachWorkflow(subgraphCache[name])
    await useWorkflowService().openWorkflow(subgraphCache[name])
    const canvas = useCanvasStore().getCanvas()
    if (canvas.graph && 'subgraph' in canvas.graph.nodes[0])
      canvas.setGraph(canvas.graph.nodes[0].subgraph)
  }
  function getBlueprint(nodeType: string): ComfyWorkflowJSON {
    const name = nodeType.slice(BLUEPRINT_TYPE_PREFIX.length)
    if (!(name in subgraphCache))
      //As loading is blocked on in startup, this can likely be changed to invalid type
      throw new Error('not yet loaded')
    return structuredClone(
      toPublishedState(subgraphCache[name].changeTracker.initialState),
    )
  }
  async function deleteBlueprint(nodeType: string) {
    const name = nodeType.slice(BLUEPRINT_TYPE_PREFIX.length)
    if (!(name in subgraphCache)) throw new Error('not yet loaded')

    if (isGlobalBlueprint(name)) {
      useToast().warning(t('subgraphStore.cannotDeleteGlobal'), {
        duration: 4000,
      })
      return
    }

    if (
      !(await useDialogService().confirm({
        title: t('subgraphStore.confirmDeleteTitle'),
        type: 'delete',
        message: t('subgraphStore.confirmDelete'),
        itemList: [name],
      }))
    )
      return

    await subgraphCache[name].delete()
    delete subgraphCache[name]
    nodeDefStore.removeBlueprintNodeDef(nodeType)
  }
  function isSubgraphBlueprint(
    workflow: unknown,
  ): workflow is SubgraphBlueprint {
    return workflow instanceof SubgraphBlueprint
  }

  function isGlobalBlueprint(name: string): boolean {
    const nodeDef = nodeDefStore.blueprintNodeDefsByName.get(
      BLUEPRINT_TYPE_PREFIX + name,
    )
    return nodeDef !== undefined && nodeDef.isGlobal === true
  }

  function isUserBlueprint(nodeType?: string): boolean {
    if (!nodeType?.startsWith(BLUEPRINT_TYPE_PREFIX)) return false
    const name = nodeType.slice(BLUEPRINT_TYPE_PREFIX.length)
    return name in subgraphCache && !isGlobalBlueprint(name)
  }

  return {
    deleteBlueprint,
    editBlueprint,
    fetchSubgraphs,
    getBlueprint,
    isGlobalBlueprint,
    isSubgraphBlueprint,
    isUserBlueprint,
    publishSubgraph,
  }
})
