#!/usr/bin/env tsx
import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'

interface ReleaseInfo {
  current_version: string
  target_minor: number
  target_version: string
  target_branch: string
  needs_release: boolean
  pending_bump: boolean
  latest_patch_tag: string | null
  branch_version: string | null
  branch_head_sha: string | null
  tag_commit_sha: string | null
  diff_url: string
  release_pr_url: string | null
}

function exec(command: string, cwd?: string): string {
  try {
    return execSync(command, {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim()
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    const cwdInfo = cwd ? ` in directory: ${cwd}` : ''
    console.error(
      `Command failed: ${command}${cwdInfo}\nError: ${errorMessage}`,
    )
    return ''
  }
}

function parseRequirementsVersion(requirementsPath: string): string | null {
  if (!fs.existsSync(requirementsPath)) {
    console.error(`Requirements file not found: ${requirementsPath}`)
    return null
  }

  const content = fs.readFileSync(requirementsPath, 'utf-8')
  const match = content.match(
    /comfyui-frontend-package\s*(?:==|>=|<=|~=|>|<)\s*([0-9]+\.[0-9]+\.[0-9]+)/,
  )

  if (!match) {
    console.error(
      'Could not find comfyui-frontend-package version in requirements.txt',
    )
    return null
  }

  return match[1]
}

function isValidSemver(version: unknown): boolean {
  if (!version || typeof version !== 'string') {
    return false
  }

  const parts = version.split('.')
  if (parts.length !== 3) {
    return false
  }

  return parts.every((part) => {
    const num = Number(part)
    return Number.isFinite(num) && num >= 0 && String(num) === part
  })
}

function parseTargetBranchOverride(
  branch: string,
): { major: number; minor: number; branch: string } | null {
  const match = branch.match(/^core\/(\d+)\.(\d+)$/)
  if (!match) {
    return null
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    branch,
  }
}

function computeTargetVersion(
  targetMajor: number,
  targetMinor: number,
  latestPatchTag: string | null,
  hasPendingCommits: boolean,
): string | null {
  if (!latestPatchTag) {
    return `${targetMajor}.${targetMinor}.0`
  }

  const tagVersion = latestPatchTag.replace('v', '')
  if (!isValidSemver(tagVersion)) {
    return null
  }

  const existingPatch = Number(tagVersion.split('.')[2])
  return hasPendingCommits
    ? `${targetMajor}.${targetMinor}.${existingPatch + 1}`
    : tagVersion
}

function compareSemver(a: string, b: string): number {
  const [aMajor, aMinor, aPatch] = a.split('.').map(Number)
  const [bMajor, bMinor, bPatch] = b.split('.').map(Number)
  return aMajor - bMajor || aMinor - bMinor || aPatch - bPatch
}

function resolveTargetVersion({
  targetMajor,
  targetMinor,
  latestPatchTag,
  hasPendingCommits,
  branchVersion,
}: {
  targetMajor: number
  targetMinor: number
  latestPatchTag: string | null
  hasPendingCommits: boolean
  branchVersion: string | null
}): {
  targetVersion: string
  pendingBump: boolean
  needsRelease: boolean
} | null {
  const taggedVersion = latestPatchTag?.replace(/^v/, '') ?? null
  const [branchMajor, branchMinor] = branchVersion?.split('.').map(Number) ?? []

  if (
    branchVersion !== null &&
    isValidSemver(branchVersion) &&
    branchMajor === targetMajor &&
    branchMinor === targetMinor &&
    (taggedVersion === null || compareSemver(branchVersion, taggedVersion) > 0)
  ) {
    return {
      targetVersion: branchVersion,
      pendingBump: true,
      needsRelease: false,
    }
  }

  const targetVersion = computeTargetVersion(
    targetMajor,
    targetMinor,
    latestPatchTag,
    hasPendingCommits,
  )
  return targetVersion
    ? { targetVersion, pendingBump: false, needsRelease: hasPendingCommits }
    : null
}

function branchExists(branch: string, repoPath: string): boolean {
  return Boolean(exec(`git rev-parse --verify origin/${branch}`, repoPath))
}

function getBranchVersion(branch: string, repoPath: string): string | null {
  const raw = exec(`git show origin/${branch}:package.json`, repoPath)
  if (!raw) {
    return null
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      typeof parsed.version === 'string'
    ) {
      return parsed.version
    }
  } catch {
    console.error(`Could not parse package.json on ${branch}`)
  }
  return null
}

function getLatestPatchTag(
  repoPath: string,
  major: number,
  minor: number,
): string | null {
  exec('git fetch --tags', repoPath)

  const latestTag = exec(
    `git tag -l 'v${major}.${minor}.*' --sort=-version:refname | head -n 1`,
    repoPath,
  )

  if (!latestTag) {
    return null
  }

  const validTagRegex = /^v\d+\.\d+\.\d+$/
  if (!validTagRegex.test(latestTag)) {
    console.error(
      `Latest tag for version ${major}.${minor} is not valid semver: ${latestTag}`,
    )
    return null
  }

  return latestTag
}

function resolveRelease(
  comfyuiRepoPath: string,
  frontendRepoPath: string,
): ReleaseInfo | null {
  const requirementsPath = path.join(comfyuiRepoPath, 'requirements.txt')
  const currentVersion = parseRequirementsVersion(requirementsPath)

  if (!currentVersion) {
    return null
  }

  if (!isValidSemver(currentVersion)) {
    console.error(
      `Invalid semantic version format: ${currentVersion}. Expected format: X.Y.Z`,
    )
    return null
  }

  const [currentMajor, currentMinor] = currentVersion.split('.').map(Number)

  exec('git fetch origin', frontendRepoPath)

  let targetMajor = currentMajor
  let targetMinor: number
  let targetBranch: string

  const targetBranchOverride = process.env.TARGET_BRANCH?.trim()

  if (targetBranchOverride) {
    const parsed = parseTargetBranchOverride(targetBranchOverride)
    if (!parsed) {
      console.error(
        `Invalid TARGET_BRANCH: "${targetBranchOverride}". Expected format: core/<major>.<minor> (e.g. core/1.47 or core/2.0)`,
      )
      return null
    }

    targetMajor = parsed.major
    targetMinor = parsed.minor
    targetBranch = parsed.branch

    if (!branchExists(targetBranch, frontendRepoPath)) {
      console.error(
        `Manual override branch ${targetBranch} does not exist in frontend repo`,
      )
      return null
    }

    console.error(
      `Manual override: targeting ${targetBranch} (ignoring release_type)`,
    )
  } else {
    const releaseTypeInput =
      process.env.RELEASE_TYPE?.trim().toLowerCase() || 'minor'
    if (releaseTypeInput !== 'minor' && releaseTypeInput !== 'patch') {
      console.error(
        `Invalid RELEASE_TYPE: "${releaseTypeInput}". Expected "minor" or "patch"`,
      )
      return null
    }
    const releaseType: 'minor' | 'patch' = releaseTypeInput

    if (releaseType === 'patch') {
      targetMinor = currentMinor
      targetBranch = `core/${targetMajor}.${targetMinor}`

      if (!branchExists(targetBranch, frontendRepoPath)) {
        console.error(
          `Patch release requested but branch ${targetBranch} does not exist`,
        )
        return null
      }

      console.error(
        `Patch release: targeting current production branch ${targetBranch}`,
      )
    } else {
      targetMinor = currentMinor + 1
      targetBranch = `core/${targetMajor}.${targetMinor}`

      if (!branchExists(targetBranch, frontendRepoPath)) {
        targetMinor = currentMinor
        targetBranch = `core/${targetMajor}.${targetMinor}`

        if (!branchExists(targetBranch, frontendRepoPath)) {
          console.error(
            `Neither core/${targetMajor}.${currentMinor + 1} nor core/${targetMajor}.${currentMinor} branches exist in frontend repo`,
          )
          return null
        }

        console.error(
          `Next minor branch core/${targetMajor}.${currentMinor + 1} not found, falling back to core/${targetMajor}.${currentMinor} for minor release`,
        )
      }
    }
  }

  const latestPatchTag = getLatestPatchTag(
    frontendRepoPath,
    targetMajor,
    targetMinor,
  )

  const branchVersion = getBranchVersion(targetBranch, frontendRepoPath)
  const branchHeadSha = exec(
    `git rev-parse origin/${targetBranch}`,
    frontendRepoPath,
  )

  let hasPendingCommits = true
  let tagCommitSha: string | null = null

  if (latestPatchTag) {
    tagCommitSha = exec(`git rev-list -n 1 ${latestPatchTag}`, frontendRepoPath)

    const commitsBetween = exec(
      `git rev-list ${latestPatchTag}..origin/${targetBranch} --count`,
      frontendRepoPath,
    )
    const commitCount = parseInt(commitsBetween, 10)
    hasPendingCommits = !isNaN(commitCount) && commitCount > 0
  }

  const resolved = resolveTargetVersion({
    targetMajor,
    targetMinor,
    latestPatchTag,
    hasPendingCommits,
    branchVersion,
  })
  if (!resolved) {
    console.error(
      `Invalid tag version format: ${latestPatchTag}. Expected format: vX.Y.Z`,
    )
    return null
  }

  const { targetVersion, pendingBump, needsRelease } = resolved

  if (pendingBump) {
    console.error(
      `${targetBranch} is at ${branchVersion} but its newest tag is ${latestPatchTag ?? '(none)'}: the bump already landed and was never released.`,
    )
  }

  const diffUrl = `https://github.com/Comfy-Org/ComfyUI_frontend/compare/v${currentVersion}...v${targetVersion}`

  return {
    current_version: currentVersion,
    target_minor: targetMinor,
    target_version: targetVersion,
    target_branch: targetBranch,
    needs_release: needsRelease,
    pending_bump: pendingBump,
    latest_patch_tag: latestPatchTag,
    branch_version: branchVersion,
    branch_head_sha: branchHeadSha,
    tag_commit_sha: tagCommitSha,
    diff_url: diffUrl,
    release_pr_url: null,
  }
}

function main(): void {
  const comfyuiRepoPath = process.argv[2]
  const frontendRepoPath = process.argv[3] || process.cwd()

  if (!comfyuiRepoPath) {
    console.error(
      'Usage: resolve-comfyui-release.ts <comfyui-repo-path> [frontend-repo-path]',
    )
    process.exit(1)
  }

  const releaseInfo = resolveRelease(comfyuiRepoPath, frontendRepoPath)

  if (!releaseInfo) {
    console.error('Failed to resolve release information')
    process.exit(1)
  }

  // oxlint-disable-next-line no-console
  console.log(JSON.stringify(releaseInfo, null, 2))
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main()
}

export {
  computeTargetVersion,
  isValidSemver,
  parseRequirementsVersion,
  parseTargetBranchOverride,
  resolveRelease,
  resolveTargetVersion,
}
