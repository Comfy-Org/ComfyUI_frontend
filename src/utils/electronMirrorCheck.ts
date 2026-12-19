import { electronAPI } from '@/utils/envUtil'
import { isValidUrl } from '@/utils/formatUtil'

export const checkMirrorReachable = async (mirror: string) => {
  return (
    isValidUrl(mirror) && (await electronAPI().NetWork.canAccessUrl(mirror))
  )
}
