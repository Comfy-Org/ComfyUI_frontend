/** Node types the frontend registers itself. The backend node list (`object_info`) never has them. */
export const FrontendOnlyNodeType = {
  Note: 'Note',
  MarkdownNote: 'MarkdownNote',
  Reroute: 'Reroute',
  PrimitiveNode: 'PrimitiveNode',
  PrimitiveCombo: 'PrimitiveCombo',
} as const
