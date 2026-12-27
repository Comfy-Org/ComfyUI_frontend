import type { NavItemData } from '@comfyorg/design-system/lib/navigation/types'

import { st } from '@/i18n'
import { getCategoryIcon } from '@/utils/categoryUtil'

/** The Templates sidebar items that are not template categories, by key. */
export function virtualNavItem(key: string): NavItemData | undefined {
  if (key === 'all')
    return {
      id: key,
      label: st('templateWorkflows.category.All', 'All Templates'),
      icon: getCategoryIcon('all'),
    }
  if (key === 'popular')
    return {
      id: key,
      label: st('templateWorkflows.category.Popular', 'Popular'),
      icon: 'icon-[lucide--flame]',
    }
  if (key === 'partner-nodes')
    return {
      id: key,
      label: st('templateWorkflows.category.Partner Nodes', 'Partner Nodes'),
      icon: 'icon-[lucide--handshake]',
    }
  return undefined
}
