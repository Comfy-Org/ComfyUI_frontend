export type RunMode = 'plain' | 'Run A' | 'Run B'

const RUN_MODE_TEXT: Record<RunMode, string> = {
  plain: 'plain run',
  'Run A': 'Run A: ComfyCompatibilityNodes stand-ins',
  'Run B': 'Run B: upstream patches applied',
}

/** Run A installs ComfyCompatibilityNodes beside the packs; Run B applies its upstream patches to them. */
export function runModeFrom(env: Record<string, string | undefined>): RunMode {
  if (env.NODES2_ACCEPTANCE_COMPAT_PACK) return 'Run A'
  if (env.NODES2_ACCEPTANCE_UPSTREAM_PATCHES) return 'Run B'
  return 'plain'
}

export interface Build {
  commit: string
  mode?: RunMode
}

/** The frontend commit, with the run mode when the data records one. */
export function buildLabel({ commit, mode }: Build) {
  return mode ? `${commit} (${RUN_MODE_TEXT[mode]})` : commit
}
