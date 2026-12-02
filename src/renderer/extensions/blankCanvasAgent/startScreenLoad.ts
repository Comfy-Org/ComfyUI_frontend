interface TabLike {
  isTemporary: boolean
  path: string
}

const WORKFLOWS_DIR = 'workflows/'

/** The tab a start-screen template loads into: the active one if it's an empty, unsaved tab. */
export function startScreenLoadTarget<T extends TabLike>(
  active: T | null,
  { isEmpty }: { isEmpty: boolean }
): T | undefined {
  return active?.isTemporary && isEmpty ? active : undefined
}

/** The path that names a tab after its template, numbered like new tabs when taken. */
export function templateTabPath(
  templateName: string,
  isTaken: (path: string) => boolean
): string {
  const pathFor = (copy: number) =>
    copy === 1
      ? `${WORKFLOWS_DIR}${templateName}.json`
      : `${WORKFLOWS_DIR}${templateName} (${copy}).json`
  let copy = 1
  while (isTaken(pathFor(copy))) copy++
  return pathFor(copy)
}
