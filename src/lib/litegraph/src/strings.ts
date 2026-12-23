import type { ISlotType } from '@comfyorg/graph-model/interfaces'

export function parseSlotTypes(type: ISlotType): string[] {
  return type == '' || type == '0'
    ? ['*']
    : String(type).toLowerCase().split(',')
}

export function nextUniqueName(
  name: string,
  existingNames: string[] = [],
): string {
  let i = 1
  const baseName = name
  while (existingNames.includes(name)) {
    name = `${baseName}_${i++}`
  }
  return name
}
