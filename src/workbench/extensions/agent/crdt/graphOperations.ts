import type { Op, OpBase } from '@comfyorg/comfy-multi-player'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never

export type GraphOperation = DistributiveOmit<Op, keyof OpBase>
