import { isCloud } from '@/platform/distribution/types'

type NamedSkill = {
  name: string
  description: string
}

function builtinSkillNameKey(name: string): string {
  return isCloud ? name : name.toLowerCase()
}

export function matchesBuiltinSkillName(
  candidate: string,
  target: string,
): boolean {
  return builtinSkillNameKey(candidate) === builtinSkillNameKey(target)
}

export function filterVisibleBuiltinSkills<TBuiltin extends { name: string }>(
  builtins: TBuiltin[],
  packs: readonly { name: string }[],
): TBuiltin[] {
  if (!isCloud) return builtins
  const userSkillNames = new Set(packs.map((pack) => pack.name))
  return builtins.filter((skill) => !userSkillNames.has(skill.name))
}

export function filterVisibleUserPacks<TPack extends { name: string }>(
  packs: TPack[],
  builtins: readonly { name: string }[],
): TPack[] {
  if (isCloud || builtins.length === 0) return packs
  const builtinKeys = new Set(
    builtins.map((skill) => builtinSkillNameKey(skill.name)),
  )
  return packs.filter(
    (pack) => !builtinKeys.has(builtinSkillNameKey(pack.name)),
  )
}

export function findCatalogSkill<
  TBuiltin extends NamedSkill,
  TPack extends NamedSkill,
>(
  name: string,
  catalog: {
    visibleSkills: readonly TBuiltin[]
    visibleUserPacks: readonly TPack[]
    builtinConfirmed?: boolean
    builtinSettled?: boolean
    userConfirmed?: boolean
  },
): TBuiltin | TPack | undefined {
  const {
    visibleSkills,
    visibleUserPacks,
    builtinConfirmed = true,
    builtinSettled = true,
    userConfirmed = true,
  } = catalog
  if (isCloud) {
    if (!userConfirmed) return undefined
    const pack = visibleUserPacks.find((item) => item.name === name)
    if (pack) return pack
    if (!builtinConfirmed) return undefined
    return visibleSkills.find((item) =>
      matchesBuiltinSkillName(item.name, name),
    )
  }
  if (builtinConfirmed) {
    const builtin = visibleSkills.find((item) =>
      matchesBuiltinSkillName(item.name, name),
    )
    if (builtin) return builtin
  }
  if (!builtinSettled || !userConfirmed) return undefined
  return visibleUserPacks.find((item) => item.name === name)
}
