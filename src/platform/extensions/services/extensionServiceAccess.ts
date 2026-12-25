import type { ComfyExtension } from '@/types/comfy'

type NodeOutputsHookArgs = Parameters<
  NonNullable<ComfyExtension['onNodeOutputsUpdated']>
>

interface ExtensionServiceAccess {
  invokeExtensions(
    method: 'onNodeOutputsUpdated',
    nodeOutputs: NodeOutputsHookArgs[0],
    replayedNodes?: NodeOutputsHookArgs[2],
  ): unknown
}

/** `useExtensionService` for `queueStore`, which `extensionService` reaches through the widget stores. */
export let useExtensionServiceAccess: () => ExtensionServiceAccess

/** Called by `extensionService` when it loads. */
export function provideExtensionService(
  useService: () => ExtensionServiceAccess,
): void {
  useExtensionServiceAccess = useService
}
