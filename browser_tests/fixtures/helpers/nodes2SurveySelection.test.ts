import type { SelectionInput } from '@e2e/fixtures/helpers/nodes2SurveySelection'
import {
  knownBrokenTypes,
  selectSurveyTypes,
  stringLiterals,
} from '@e2e/fixtures/helpers/nodes2SurveySelection'
import { describe, expect, it } from 'vitest'

function input(overrides: Partial<SelectionInput> = {}): SelectionInput {
  return {
    types: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta'],
    frontendOnly: [],
    scriptStrings: new Set(),
    cloudUsers: new Map(),
    hasScripts: true,
    ...overrides,
  }
}

const typesOf = (selected: ReturnType<typeof selectSurveyTypes>) =>
  selected.map((entry) => entry.type)

describe('selectSurveyTypes', () => {
  it('picks the node types the pack scripts name, and its frontend-only types', () => {
    const selected = selectSurveyTypes(
      input({
        frontendOnly: ['Eta'],
        scriptStrings: new Set(['Beta', 'not a node']),
      }),
    )

    expect(typesOf(selected)).toEqual(['Eta', 'Beta'])
    expect(selected[1].reasons).toEqual(['named in pack scripts'])
  })

  it('adds the most-used types on Cloud, with their user counts', () => {
    const selected = selectSurveyTypes(
      input({
        scriptStrings: new Set(['Beta']),
        cloudUsers: new Map([['Gamma', 40]]),
      }),
    )

    expect(typesOf(selected)).toEqual(['Beta', 'Gamma'])
    expect(selected[1]).toMatchObject({
      cloudUsers: 40,
      reasons: ['most used on Cloud'],
    })
  })

  it('always surveys the node types known to be broken, so they stay measured from run to run', () => {
    const selected = selectSurveyTypes(
      input({
        scriptStrings: new Set(['Beta']),
        knownBroken: new Set(['Zeta']),
      }),
    )

    expect(selected[0]).toMatchObject({
      type: 'Zeta',
      reasons: ['known broken on Nodes 2.0'],
    })
  })

  it("surveys the node a broken stand-in stands in for, but not another pack's or a by-design entry's", () => {
    expect(
      knownBrokenTypes(
        [
          { pack: 'pack', type: 'Zeta (Compat)', status: 'broken' },
          { pack: 'pack', type: 'Eta', status: 'by-design' },
          { pack: 'other', type: 'Beta', status: 'broken' },
        ],
        'pack',
      ),
    ).toEqual(new Set(['Zeta']))
  })

  it('samples a pack whose scripts name none of its nodes', () => {
    const selected = selectSurveyTypes(input())

    expect(typesOf(selected)).toHaveLength(5)
    expect(selected.every((entry) => entry.reasons.includes('sample'))).toBe(
      true,
    )
  })

  it('surveys only the most-used types of a pack without frontend scripts', () => {
    const selected = selectSurveyTypes(
      input({ hasScripts: false, cloudUsers: new Map([['Delta', 9]]) }),
    )

    expect(typesOf(selected)).toEqual(['Delta'])
  })
})

describe('stringLiterals', () => {
  it('reads single, double and template string literals', () => {
    expect(
      stringLiterals(
        `if (nodeData.name === "Alpha" || type == 'Beta+') x = \`Gamma\``,
      ),
    ).toEqual(['Alpha', 'Beta+', 'Gamma'])
  })
})
