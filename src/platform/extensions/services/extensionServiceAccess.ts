import type { ComfyExtension } from '@/types/comfy'

interface ExtensionServiceAccess {
  invokeExtensions(
    method: 'onNodeOutputsUpdated',
    ...args: Parameters<NonNullable<ComfyExtension['onNodeOutputsUpdated']>>
  ): unknown
}

export let useExtensionServiceAccess: () => ExtensionServiceAccess

export function provideExtensionService(
  useService: () => ExtensionServiceAccess,
): void {
  useExtensionServiceAccess = useService
}
