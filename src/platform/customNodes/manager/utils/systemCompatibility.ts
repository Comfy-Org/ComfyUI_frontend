import { isEmpty, isNil } from 'es-toolkit/compat'

import type {
  RegistryAccelerator,
  RegistryOS,
} from '@/platform/customNodes/manager/types/compatibility.types'
import type { ConflictDetail } from '@/platform/customNodes/manager/types/conflictDetectionTypes'

function getRegistryOS(systemOS?: string): RegistryOS | undefined {
  if (!systemOS) return undefined

  const lower = systemOS.toLowerCase()
  if (lower.includes('darwin') || lower.includes('mac')) return 'macOS'
  if (lower.includes('win')) return 'Windows'
  if (lower.includes('linux')) return 'Linux'

  return undefined
}

function getRegistryAccelerator(
  deviceType?: string,
): RegistryAccelerator | undefined {
  if (!deviceType) return undefined

  const lower = deviceType.toLowerCase()
  if (lower === 'cuda') return 'CUDA'
  if (lower === 'mps') return 'Metal'
  if (lower === 'rocm') return 'ROCm'
  if (lower === 'cpu') return 'CPU'

  return undefined
}

export function checkOSCompatibility(
  supported?: RegistryOS[] | null,
  current?: string,
): ConflictDetail | null {
  if (isNil(supported) || isEmpty(supported)) return null

  const currentOS = getRegistryOS(current)
  if (!currentOS) {
    return {
      type: 'os',
      current_value: 'Unknown',
      required_value: supported.join(', '),
    }
  }

  if (!supported.includes(currentOS)) {
    return {
      type: 'os',
      current_value: currentOS,
      required_value: supported.join(', '),
    }
  }

  return null
}

export function checkAcceleratorCompatibility(
  supported?: RegistryAccelerator[] | null,
  current?: string,
): ConflictDetail | null {
  if (isNil(supported) || isEmpty(supported)) return null

  const currentAcc = getRegistryAccelerator(current)
  if (!currentAcc) {
    return {
      type: 'accelerator',
      current_value: 'Unknown',
      required_value: supported.join(', '),
    }
  }

  if (!supported.includes(currentAcc)) {
    return {
      type: 'accelerator',
      current_value: currentAcc,
      required_value: supported.join(', '),
    }
  }

  return null
}

export function normalizeOSList(
  osValues?: string[] | null,
): RegistryOS[] | undefined {
  if (isNil(osValues) || isEmpty(osValues)) return undefined

  if (osValues.some((os) => os.toLowerCase() === 'os independent')) {
    return undefined
  }

  const validOS: RegistryOS[] = []
  osValues.forEach((os) => {
    if (os === 'Windows' || os === 'macOS' || os === 'Linux') {
      if (!validOS.includes(os)) validOS.push(os)
    }
  })

  return validOS.length > 0 ? validOS : undefined
}
