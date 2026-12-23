export function toSafeBranchName(branch: string): string {
  return branch.replaceAll('/', '-')
}

const BACKPORT_BRANCH_PATTERN = /^(?:.*\/)?backport-\d+-to-(.+)$/

export function isBackportBranchForBase(
  headRef: string,
  baseRef: string,
): boolean {
  const match = BACKPORT_BRANCH_PATTERN.exec(headRef)
  if (!match) return false
  return match[1] === toSafeBranchName(baseRef)
}

export interface PullRequestSummary {
  number: number
  headRefName: string
  baseRefName: string
  labels: { name: string }[]
}

const BACKPORT_LABEL = 'backport'

export function planBackportLabels(prs: PullRequestSummary[]): number[] {
  const needsLabel = prs.filter(
    (pr) =>
      isBackportBranchForBase(pr.headRefName, pr.baseRefName) &&
      !pr.labels.some((label) => label.name === BACKPORT_LABEL),
  )
  return [...new Set(needsLabel.map((pr) => pr.number))].sort((a, b) => a - b)
}
