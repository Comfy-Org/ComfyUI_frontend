import { describe, expect, it } from 'vitest'

import { buildFailureLine } from './buildFailureLine'

const REPO = 'https://github.com/octocat/qa-repo-that-does-not-exist-1203'

describe(buildFailureLine, () => {
  it.for([
    [
      'a repository that does not exist',
      `freeze: freeze a793cc5f-e674-400f-842f-4a45f531ddab: pin node "qa-repo-that-does-not-exist-1203" "": resolve "${REPO}" "": git ls-remote: repository not found or not accessible: remote: Repository not found.\nfatal: repository '${REPO}/' not found`,
      "Couldn't find github.com/octocat/qa-repo-that-does-not-exist-1203. Check the address and that the repository is public.",
    ],
    [
      'a repository address ending in .git',
      `freeze: pin node "Pack" "main": resolve "https://github.com/a/pack.git" "main": git ls-remote: repository not found or not accessible: denied`,
      "Couldn't find github.com/a/pack. Check the address and that the repository is public.",
    ],
    [
      'a repository address without its credentials or query',
      `freeze: pin node "Pack" "main": resolve "https://user:secret@github.com/a/pack/?token=t#x" "main": git ls-remote: repository not found or not accessible: denied`,
      "Couldn't find github.com/a/pack. Check the address and that the repository is public.",
    ],
    [
      'a pin that ran into a more specific stage',
      'freeze: freeze v1: pin node "Pack" "main": resolve "https://github.com/a/pack" "main": the package index was temporarily unavailable',
      'The Python package index was down. Try again in a few minutes.',
    ],
    [
      'a version the repository does not have',
      'assemble: freeze v1: pin node "BizyAir" "v1.0.0": resolve "https://github.com/siliconflow/BizyAir" "v1.0.0": ref not found in remote advertisement: ref not found in remote advertisement',
      'BizyAir has no version v1.0.0.',
    ],
    [
      'a pack that could not be reached',
      'freeze: freeze v1: pin node "Pack" "main": resolve "https://github.com/a/pack" "main": git ls-remote: exit status 128',
      "Couldn't fetch Pack.",
    ],
    [
      'dependencies that conflict',
      'assemble: the dependencies could not be installed: apply pin set: Because numba==0.62.1 depends on numpy>=1.22,<2.4',
      "The custom nodes' dependencies couldn't be installed together.",
    ],
    [
      'a source that did not download',
      'assemble: a source could not be downloaded',
      "A custom node or model couldn't be downloaded.",
    ],
    [
      'a build that ran out of time',
      'assemble: sandbox build-x: build exceeded its active deadline',
      'The build took too long and was stopped.',
    ],
    [
      'the innermost stage when stages are nested',
      'assemble: the dependencies could not be installed: apply pin set: the package index was temporarily unavailable',
      'The Python package index was down. Try again in a few minutes.',
    ],
    [
      'a stage phrase that wraps the pin',
      `assemble: a custom node's GitHub repository is missing or private: freeze v1: pin node "X" "": resolve "https://github.com/a/x" "": git ls-remote: exit status 128`,
      "A custom node's GitHub repository is missing or private.",
    ],
    [
      'the last pin in a chain',
      'pin node "PackA" "v1": pin node "PackB" "v2": resolve "https://github.com/a/b" "v2": ref not found in remote advertisement',
      'PackB has no version v2.',
    ],
    [
      'a version with an escaped quote',
      'pin node "Pack" "release\\"1": resolve "https://github.com/a/pack" "x": ref not found in remote advertisement',
      'Pack has no version release"1.',
    ],
    ['a stopped build', 'stopped', 'The build was stopped.'],
  ] as const)('explains %s', ([, reason, line]) => {
    expect(buildFailureLine(reason)).toBe(line)
  })

  it.for([
    '',
    'failed',
    'assemble: boom',
    'not-found',
    'freeze: pin node "" "main": resolve "git@github.com:a/b" "main": git ls-remote: exit status 128',
  ])('says nothing for %j', (reason) => {
    expect(buildFailureLine(reason)).toBeUndefined()
  })
})
