const unfollowed = new Set<string>()

export function markDocumentUnfollowed(workflowId: string): void {
  unfollowed.add(workflowId)
}

export function markDocumentCaughtUp(workflowId: string): void {
  unfollowed.delete(workflowId)
}

export function documentMayHaveMissedFrames(workflowId: string): boolean {
  return unfollowed.has(workflowId)
}
