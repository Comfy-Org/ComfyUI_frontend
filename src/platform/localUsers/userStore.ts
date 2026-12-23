import type { UserConfigResponse } from '@comfyorg/api-client/types'
import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { isCloud } from '@/platform/distribution/types'
import { loadUserStylesheet } from '@/platform/localUsers/userStylesheet'
import { api } from '@/scripts/api'

export interface User {
  userId: string
  username: string
}

export const useUserStore = defineStore('user', () => {
  /**
   * The user config. null if not loaded.
   */
  const userConfig = ref<UserConfigResponse | null>(null)
  /**
   * The current user id. null if not logged in or in single user mode.
   */
  const currentUserId = ref<string | null>(null)
  const isMultiUserServer = computed(
    () => userConfig.value && 'users' in userConfig.value,
  )
  const needsLogin = computed(
    () => !currentUserId.value && isMultiUserServer.value,
  )
  const users = computed<User[]>(() =>
    Object.entries(userConfig.value?.users ?? {}).map(([userId, username]) => ({
      userId,
      username,
    })),
  )
  const currentUser = computed<User | null>(
    () =>
      users.value.find((user) => user.userId === currentUserId.value) ?? null,
  )
  const initialized = computed(() => userConfig.value !== null)

  let initializePromise: Promise<void> | null = null

  function applyIdentity(userId: string | null) {
    currentUserId.value = userId
    if (isMultiUserServer.value) {
      if (!userId) return
      api.user = userId
    }
    if (!isCloud) {
      void loadUserStylesheet({
        multiUser: Boolean(isMultiUserServer.value),
      })
    }
  }

  async function initialize() {
    initializePromise ??= (async () => {
      try {
        userConfig.value = await api.getUserConfig()
        applyIdentity(safeLocalStorage.getItem('Comfy.userId'))
      } catch (err) {
        initializePromise = null
        throw err
      }
    })()
    return initializePromise
  }

  /**
   * Create a new user.
   *
   * @param username - The username.
   * @returns The new user.
   */
  async function createUser(username: string): Promise<User> {
    const resp = await api.createUser(username)
    const data = await resp.json()
    if (resp.status >= 300) {
      throw new Error(
        data.error ??
          'Error creating user: ' + resp.status + ' ' + resp.statusText,
      )
    }
    return {
      userId: data,
      username,
    }
  }

  async function login({
    userId,
    username,
  }: {
    userId: string
    username: string
  }) {
    applyIdentity(userId)
    safeLocalStorage.setItem('Comfy.userId', userId)
    safeLocalStorage.setItem('Comfy.userName', username)
  }

  /**
   * Logout the current user.
   */
  async function logout() {
    safeLocalStorage.removeItem('Comfy.userId')
    safeLocalStorage.removeItem('Comfy.userName')
  }

  return {
    users,
    currentUser,
    isMultiUserServer,
    needsLogin,
    initialized,
    initialize,
    createUser,
    login,
    logout,
  }
})
