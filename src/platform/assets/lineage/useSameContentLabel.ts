import { useI18n } from 'vue-i18n'

const FEWEST_COPIES = 2

/** Names a set of copies, with a "+" while more of them can exist. */
export function useSameContentLabel() {
  const { t } = useI18n()
  return (listed: number, isCut: boolean) => {
    const count = Math.max(listed, FEWEST_COPIES)
    const more = isCut || listed < FEWEST_COPIES ? '+' : ''
    return t('assetLineage.sameContentAsFiles', { count: `${count}${more}` })
  }
}
