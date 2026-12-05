export const CORE_PART_ORDER = ['id', 'lifecycle', 'source'] as const

export type CoreBadgePart = (typeof CORE_PART_ORDER)[number]

export interface CoreBadgeData {
  kind: 'core'
  part: CoreBadgePart
  text: string
  bgColor?: string
  fgColor?: string
}

interface CreditsBadgeData {
  kind: 'credits'
  text: string
  bgColor?: string
  fgColor?: string
}

export type BadgeData = CoreBadgeData | CreditsBadgeData
