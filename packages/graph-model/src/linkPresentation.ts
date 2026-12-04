export interface LinkPresentation {
  hidden?: boolean
  label?: string
}

/** An output slot's name, inherited by the hidden links it creates. */
export interface SerialisedOutputName {
  nodeId: number | string
  slot: number
  name: string
}
