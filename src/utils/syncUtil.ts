import type { UserDataFullInfo } from '@comfyorg/api-client/types'

import { api } from '@/scripts/api'

export async function syncEntities<T>(
  dir: string,
  entityByPath: Record<string, T>,
  createEntity: (file: UserDataFullInfo & { path: string }) => T,
  updateEntity: (entity: T, file: UserDataFullInfo & { path: string }) => void,
  exclude: (file: T) => boolean = () => false,
  beforeDelete: (entity: T, path: string) => boolean = () => true,
) {
  const files = (await api.listUserDataFullInfo(dir)).map((file) => ({
    ...file,
    path: dir ? `${dir}/${file.path}` : file.path,
  }))

  for (const file of files) {
    const existingEntity = entityByPath[file.path]

    if (!existingEntity) {
      entityByPath[file.path] = createEntity(file)
    } else if (exclude(existingEntity)) {
      continue
    } else {
      updateEntity(existingEntity, file)
    }
  }

  for (const [path, entity] of Object.entries(entityByPath)) {
    if (exclude(entity)) continue
    if (!files.some((file) => file.path === path)) {
      if (!beforeDelete(entity, path)) continue
      delete entityByPath[path]
    }
  }
}
