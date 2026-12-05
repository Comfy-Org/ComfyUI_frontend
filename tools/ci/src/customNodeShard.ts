import {
  customNodesManifest,
  loadApplicableAutogrowCases,
  loadManifest
} from '@e2e/fixtures/customNode/manifest'

const SLICE_INDEPENDENT_TESTS = 12
const LOAD_TIERS = 3
const RUN_TIERS = 1
const TESTS_PER_PACK = 1

function expectedTestCount(): number {
  const entries = loadManifest()
  return (
    SLICE_INDEPENDENT_TESTS +
    expectedTierTestCount(entries) +
    TESTS_PER_PACK * entries.length +
    (customNodesManifest() === 'core' ? entries.length : 0) +
    entries.filter((entry) => entry.tiers.includes('run')).length +
    loadApplicableAutogrowCases().length
  )
}

function expectedTierTestCount(entries = loadManifest()): number {
  return (
    (entries.some((entry) => entry.tiers.includes('load')) ? LOAD_TIERS : 0) +
    (entries.some((entry) => entry.tiers.includes('run')) ? RUN_TIERS : 0)
  )
}

function packRows(): string[] {
  return loadManifest().map((entry) => {
    const installRef =
      'repo' in entry ? `${entry.repo}@${entry.pin}` : entry.deployRef
    return `${entry.pack}\t${installRef}`
  })
}

const lines = process.argv.includes('--expected-tests')
  ? [String(expectedTestCount())]
  : process.argv.includes('--expected-tier-tests')
    ? [String(expectedTierTestCount())]
    : packRows()

process.stdout.write(`${lines.join('\n')}\n`)
