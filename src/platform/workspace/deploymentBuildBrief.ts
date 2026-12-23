export interface MissingBuildPack {
  packId: string | null
  nodeTypes: readonly string[]
  loadFailure?: { cause: string }
}

export interface MissingBuildModel {
  name: string
  directory: string | null
  url?: string
}
