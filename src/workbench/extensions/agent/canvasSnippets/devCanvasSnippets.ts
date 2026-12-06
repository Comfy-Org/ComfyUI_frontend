/** Dev-server-only DES-1270 snippets prototype: forces the Cloud-only Ask agent entry on and answers with a fake agent. Off in builds and tests. */
export const DEV_CANVAS_SNIPPETS =
  import.meta.env.DEV && import.meta.env.MODE !== 'test'
