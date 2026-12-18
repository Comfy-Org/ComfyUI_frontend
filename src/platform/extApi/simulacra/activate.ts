import type { ExtensionRuntime } from '@/platform/extApi/runtime'
import type { ComfyExtensionContext } from '@/platform/extApi/types'

/** A dev-only simulacrum's setup, run against its pack's context; registrations end when the pack is deactivated. */
export type SimulacrumActivate = (
  ctx: ComfyExtensionContext,
  migration: ExtensionRuntime['v4Migration']
) => void | Promise<void>

/** Runs `activate` in a fresh context for `packId`, ending what the pack registered before. */
export async function activateSimulacrum(
  runtime: ExtensionRuntime,
  packId: string,
  activate: SimulacrumActivate,
  version?: string
): Promise<void> {
  runtime.deactivatePack(packId)
  await activate(runtime.packContext(packId, version), runtime.v4Migration)
}
