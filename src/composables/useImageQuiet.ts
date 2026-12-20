import { useImage } from '@vueuse/core'

export function useImageQuiet(
  options: Parameters<typeof useImage>[0],
  asyncStateOptions?: Parameters<typeof useImage>[1],
) {
  return useImage(options, {
    ...asyncStateOptions,
    onError: () => {},
  })
}
