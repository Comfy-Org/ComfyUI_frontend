import { readonly, shallowRef } from 'vue'

const editorWorkspaceId = shallowRef<string | null>(null)

export const billingAddressEditorWorkspaceId = readonly(editorWorkspaceId)

export function setBillingAddressEditorWorkspace(workspaceId: string | null) {
  editorWorkspaceId.value = workspaceId
}
