import { describe, expect, it, vi } from 'vitest'

const USE_EVERYWHERE_ROW =
  'Preset Text missing-preset message through Use Everywhere'

async function useEverywhereRow() {
  vi.resetModules()
  const { REQUIREMENTS } =
    await import('@e2e/reporters/nodes2Acceptance/requirements')
  return Object.values(REQUIREMENTS)
    .flat()
    .find((requirement) => requirement.text === USE_EVERYWHERE_ROW)
}

describe('REQUIREMENTS', () => {
  it('marks an upstream-patch row as run elsewhere only when the patches are not applied', async () => {
    vi.stubEnv('NODES2_ACCEPTANCE_UPSTREAM_PATCHES', '')
    expect((await useEverywhereRow())?.otherRun).toMatch(/upstream patches/)

    vi.stubEnv('NODES2_ACCEPTANCE_UPSTREAM_PATCHES', '/patches')
    const row = await useEverywhereRow()
    expect(row).toBeDefined()
    expect(row?.otherRun).toBeUndefined()
  })
})
