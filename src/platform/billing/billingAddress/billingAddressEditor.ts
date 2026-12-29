import { readonly, shallowRef } from 'vue'

const editorWorkspaceId = shallowRef<string | null>(null)

/** The workspace whose address correction speaks for a missing-address notice: its editor is on screen, or the server just verified the fix for that notice. Null otherwise. */
export const billingAddressEditorWorkspaceId = readonly(editorWorkspaceId)

/** Records which workspace's address correction speaks for a missing-address notice. */
export function setBillingAddressEditorWorkspace(workspaceId: string | null) {
  editorWorkspaceId.value = workspaceId
}
