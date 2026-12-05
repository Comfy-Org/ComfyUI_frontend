import { debounce } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, ref, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { ModelFile } from '@comfyorg/assets-core/schema'
import { assetService } from '@/platform/assets/services/assetService'
import { isCloud } from '@/platform/distribution/types'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { api } from '@/scripts/api'

function _findInMetadata(
  metadata: Record<string, string | null>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    if (key in metadata) {
      const value = metadata[key]
      return value || null
    }
    for (const k in metadata) {
      if (k.endsWith(key)) {
        const value = metadata[k]
        return value || null
      }
    }
  }
  return null
}

export class ComfyModelDef {
  readonly path_index: number
  readonly file_name: string
  readonly normalized_file_name: string
  readonly directory: string
  readonly simplified_file_name: string
  readonly key: string
  title: string
  architecture_id: string = ''
  author: string = ''
  resolution: string = ''
  description: string = ''
  usage_hint: string = ''
  trigger_phrase: string = ''
  tags: string[] = []
  image: string = ''
  has_loaded_metadata: boolean = false
  is_load_requested: boolean = false
  searchable: string = ''

  constructor(name: string, directory: string, pathIndex: number) {
    this.path_index = pathIndex
    this.file_name = name
    this.normalized_file_name = name.replaceAll('\\', '/')
    this.simplified_file_name = this.normalized_file_name.split('/').pop() ?? ''
    if (this.simplified_file_name.endsWith('.safetensors')) {
      this.simplified_file_name = this.simplified_file_name.slice(
        0,
        -'.safetensors'.length
      )
    }
    this.title = this.simplified_file_name
    this.directory = directory
    this.key = `${directory}/${this.normalized_file_name}`
    this.updateSearchable()
  }

  updateSearchable() {
    this.searchable = [
      this.file_name,
      this.title,
      this.author,
      this.description,
      this.trigger_phrase,
      this.tags.join(', ')
    ]
      .join('\n')
      .toLowerCase()
  }

  async load(): Promise<void> {
    if (this.has_loaded_metadata || this.is_load_requested) {
      return
    }
    if (isCloud) {
      return
    }
    this.is_load_requested = true
    try {
      const metadata = await api.viewMetadata(this.directory, this.file_name)
      if (!metadata) {
        return
      }
      this.title =
        _findInMetadata(
          metadata,
          'modelspec.title',
          'title',
          'display_name',
          'name'
        ) || this.title
      this.architecture_id =
        _findInMetadata(metadata, 'modelspec.architecture', 'architecture') ||
        ''
      this.author =
        _findInMetadata(metadata, 'modelspec.author', 'author') || ''
      this.description =
        _findInMetadata(metadata, 'modelspec.description', 'description') || ''
      this.resolution =
        _findInMetadata(metadata, 'modelspec.resolution', 'resolution') || ''
      this.usage_hint =
        _findInMetadata(metadata, 'modelspec.usage_hint', 'usage_hint') || ''
      this.trigger_phrase =
        _findInMetadata(
          metadata,
          'modelspec.trigger_phrase',
          'trigger_phrase'
        ) || ''
      this.image =
        _findInMetadata(
          metadata,
          'modelspec.thumbnail',
          'thumbnail',
          'image',
          'icon'
        ) || ''
      const tagsCommaSeparated =
        _findInMetadata(metadata, 'modelspec.tags', 'tags') || ''
      this.tags = tagsCommaSeparated.split(',').map((tag) => tag.trim())
      this.has_loaded_metadata = true
      this.updateSearchable()
    } catch (error) {
      console.error('Error loading model metadata', this.file_name, this, error)
    }
  }
}

export enum ResourceState {
  Uninitialized,
  Loading,
  Loaded
}

export function getModelPreviewUrl(model: ComfyModelDef): string {
  if (model.image) return model.image
  if (isCloud) return ''
  const extension = model.file_name.split('.').pop()
  const filename = model.file_name.replace(`.${extension}`, '.webp')
  const encodedFilename = encodeURIComponent(filename).replace(/%2F/g, '/')
  return `/api/experiment/models/preview/${encodeURIComponent(model.directory)}/${model.path_index}/${encodedFilename}`
}

const DEFAULT_MODEL_EXTENSIONS = [
  '.ckpt',
  '.pt',
  '.pt2',
  '.bin',
  '.pth',
  '.safetensors',
  '.pkl',
  '.sft'
]

function realExtensions(extensions: string[]): string[] {
  return extensions.filter((ext) => ext.startsWith('.'))
}

export function effectiveModelExtensions(
  extensions: string[] | undefined
): string[] {
  if (extensions && realExtensions(extensions).length > 0) return extensions
  return DEFAULT_MODEL_EXTENSIONS
}

export function matchesModelExtension(
  fileName: string,
  extensions: string[]
): boolean {
  const real = realExtensions(extensions)
  if (real.length === 0) return true
  const lower = fileName.toLowerCase()
  return real.some((ext) => lower.endsWith(ext.toLowerCase()))
}

export class ModelFolder {
  models: Record<string, ComfyModelDef> = {}
  state: ResourceState = ResourceState.Uninitialized

  constructor(
    public directory: string,
    private getModelsFunc: (folder: string) => Promise<ModelFile[]>,
    public readonly extensions: string[] = []
  ) {}

  get key(): string {
    return this.directory + '/'
  }

  async load() {
    if (this.state !== ResourceState.Uninitialized) {
      return this
    }
    this.state = ResourceState.Loading
    try {
      const models = await this.getModelsFunc(this.directory)
      for (const model of models) {
        if (!matchesModelExtension(model.name, this.extensions)) continue
        this.models[`${model.pathIndex}/${model.name}`] = new ComfyModelDef(
          model.name,
          this.directory,
          model.pathIndex
        )
      }
      this.state = ResourceState.Loaded
      return this
    } catch (error) {
      this.state = ResourceState.Uninitialized
      throw error
    }
  }
}

export const useModelStore = defineStore('models', () => {
  const { flags } = useFeatureFlags()
  const deploymentPick = isCloud ? useDeploymentPickStore() : undefined
  const useAssetModels = computed(
    () => flags.assetsEnabled && !deploymentPick?.bootDeployment
  )
  const modelFolderNames = ref<string[]>([])
  const modelFolderByName = ref<Record<string, ModelFolder>>({})
  const modelFolders = computed<ModelFolder[]>(() =>
    modelFolderNames.value.map(
      (folderName) => modelFolderByName.value[folderName]
    )
  )
  const models = computed<ComfyModelDef[]>(() =>
    modelFolders.value.flatMap((folder) => Object.values(folder.models))
  )
  const visibleModelFolders = computed<ModelFolder[]>(() =>
    useAssetModels.value
      ? modelFolders.value.filter(
          (folder) =>
            folder.state !== ResourceState.Loaded ||
            Object.keys(folder.models).length > 0
        )
      : modelFolders.value
  )

  function createGetModelsFunc(): (folder: string) => Promise<ModelFile[]> {
    return useAssetModels.value
      ? (folder) => assetService.getAssetModels(folder)
      : (folder) => api.getModels(folder)
  }

  const modelSource = computed(() =>
    !useAssetModels.value
      ? 'legacy-api'
      : flags.supportsModelTypeTags
        ? 'asset-model-type-tags'
        : 'asset-legacy-tags'
  )
  let committedSource = modelSource.value
  let modelFoldersRequestId = 0

  let modelDataConsumed = false

  interface PreparedModelFolders {
    requestId: number
    source: typeof modelSource.value
    names: string[]
    folders: Record<string, ModelFolder>
  }

  async function prepareModelFolders(): Promise<PreparedModelFolders | null> {
    const requestId = ++modelFoldersRequestId
    const resData = await api.getModelFolders()
    if (requestId !== modelFoldersRequestId) return null
    const getModelsFunc = createGetModelsFunc()
    const folders = reactive<Record<string, ModelFolder>>({})
    for (const folder of resData) {
      folders[folder.name] = new ModelFolder(
        folder.name,
        getModelsFunc,
        useAssetModels.value ? effectiveModelExtensions(folder.extensions) : []
      )
    }
    return {
      requestId,
      source: modelSource.value,
      names: resData.map((folder) => folder.name),
      folders
    }
  }

  function commitModelFolders({
    names,
    folders,
    source
  }: PreparedModelFolders): void {
    modelFolderNames.value = names
    modelFolderByName.value = folders
    committedSource = source
  }

  async function loadModelFolders(): Promise<boolean> {
    const prepared = await prepareModelFolders()
    if (!prepared) return false
    while (prepared.requestId === modelFoldersRequestId) {
      const pendingFolders = modelFolders.value
        .filter(
          (folder) =>
            folder.state !== ResourceState.Uninitialized &&
            folder.directory in prepared.folders
        )
        .map((folder) => prepared.folders[folder.directory])
        .filter((folder) => folder.state === ResourceState.Uninitialized)
      if (pendingFolders.length === 0) {
        commitModelFolders(prepared)
        return true
      }
      if (prepared.source !== committedSource) commitModelFolders(prepared)
      await Promise.all(pendingFolders.map((folder) => folder.load()))
    }
    return false
  }

  async function getLoadedModelFolder(
    folderName: string
  ): Promise<ModelFolder | null> {
    modelDataConsumed = true
    const folder = Object.hasOwn(modelFolderByName.value, folderName)
      ? modelFolderByName.value[folderName]
      : undefined
    return folder ? await folder.load() : null
  }

  async function loadModels() {
    modelDataConsumed = true
    for (let attempt = 0; attempt < 3; attempt++) {
      if (modelFolderNames.value.length > 0) break
      if (await loadModelFolders()) break
    }
    return Promise.all(modelFolders.value.map((folder) => folder.load()))
  }

  const folderRefreshIds = new Map<string, number>()

  async function refreshModelFolder(folderName: string) {
    modelDataConsumed = true
    assetService.invalidateModelBuckets()
    if (!(folderName in modelFolderByName.value)) {
      await refresh()
      return
    }
    const requestId = modelFoldersRequestId
    const refreshId = (folderRefreshIds.get(folderName) ?? 0) + 1
    folderRefreshIds.set(folderName, refreshId)
    const priorFolder = modelFolderByName.value[folderName]
    const folder = new ModelFolder(
      folderName,
      createGetModelsFunc(),
      priorFolder.extensions
    )
    await folder.load()
    if (requestId !== modelFoldersRequestId) return
    if (folderRefreshIds.get(folderName) !== refreshId) return
    if (modelFolderByName.value[folderName] !== priorFolder) return
    modelFolderByName.value[folderName] = folder
  }

  async function reloadModels(): Promise<boolean> {
    assetService.invalidateModelBuckets()
    return loadModelFolders()
  }

  async function requestModelScan() {
    if (isCloud) return
    if (!flags.assetsEnabled) return
    try {
      await assetService.seedModelAssets()
    } catch (error) {
      console.warn('Unable to start model asset scan', error)
    }
  }

  async function refresh(): Promise<boolean> {
    modelDataConsumed = true
    void requestModelScan()
    return await reloadModels()
  }

  const MODEL_RELOAD_DEBOUNCE_MS = 500

  const scheduleModelReload = debounce(async () => {
    try {
      await reloadModels()
    } catch (error) {
      console.error('Failed to reload the model library', error)
    }
  }, MODEL_RELOAD_DEBOUNCE_MS)

  const unsubscribeModelsScanned = assetService.onModelsScanned(() => {
    assetService.invalidateModelBuckets()
    if (!modelDataConsumed) return
    scheduleModelReload()
  })
  onScopeDispose(() => {
    scheduleModelReload.cancel()
    unsubscribeModelsScanned()
  })

  watch(modelSource, () => scheduleModelReload())

  return {
    models,
    modelFolders,
    visibleModelFolders,
    loadModelFolders,
    loadModels,
    getLoadedModelFolder,
    refreshModelFolder,
    refresh
  }
})
