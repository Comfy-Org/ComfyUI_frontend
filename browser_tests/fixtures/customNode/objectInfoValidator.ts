interface ObjectInfoNode {
  input?: { required?: Record<string, unknown> }
}
export type ObjectInfo = Record<string, ObjectInfoNode>

export function missingExpectedNodes(
  objectInfo: ObjectInfo,
  expectedNodes: string[],
): string[] {
  return expectedNodes.filter((name) => !(name in objectInfo))
}
