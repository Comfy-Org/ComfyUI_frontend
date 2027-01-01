import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { api } from '@/scripts/api'
import { getPathDetails } from '@/utils/formatUtil'

/**
 * Normalizes a timestamp value that may be either a number (milliseconds)
 * or an ISO 8601 string (from Go's time.Time JSON serialization) into
 * a consistent millisecond timestamp.
 */
function normalizeTimestamp(value: number | string): number {
  if (typeof value === 'string') {
    const ms = new Date(value).getTime()
    return Number.isNaN(ms) ? Date.now() : ms
  }
  return value
}

/** A refused user data load, delete or rename; no file path, so reports group. */
export class UserFileRequestError extends Error {
  constructor(
    readonly action: 'load' | 'delete' | 'rename',
    readonly status: number,
    statusText: string,
  ) {
    super(`Failed to ${action} file: ${status} ${statusText}`)
  }
}

/**
 * Keeps a rate-limited (429) user file load out of Sentry: the request already
 * used its retry budget, so it is cloud throttling, not a bug. Datadog still
 * counts it.
 */
export function rateLimitedLoadReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return error instanceof UserFileRequestError &&
    error.action === 'load' &&
    error.status === 429
    ? { sentryMode: 'never' }
    : {}
}

export async function readUserFileContent(path: string): Promise<string> {
  const resp = await api.getUserData(path)
  if (resp.status !== 200) {
    throw new UserFileRequestError('load', resp.status, resp.statusText)
  }
  return resp.text()
}

export interface UserFileSaveOptions {
  force?: boolean
  overwrite?: boolean
}

/**
 * Represents a file in the user's data directory.
 */
export class UserFile {
  /**
   * Various path components.
   * Example:
   * - path: 'dir/file.txt'
   * - directory: 'dir'
   * - fullFilename: 'file.txt'
   * - filename: 'file'
   * - suffix: 'txt'
   */
  directory: string
  fullFilename: string
  filename: string
  suffix: string | null

  isLoading: boolean = false
  content: string | null = null
  originalContent: string | null = null

  constructor(
    /**
     * Path relative to ComfyUI/user/ directory.
     */
    public path: string,
    /**
     * Last modified timestamp.
     */
    public lastModified: number,
    /**
     * File size in bytes. -1 for temporary files.
     */
    public size: number,
  ) {
    const details = getPathDetails(path)
    this.directory = details.directory
    this.fullFilename = details.fullFilename
    this.filename = details.filename
    this.suffix = details.suffix
  }

  updatePath(newPath: string) {
    const details = getPathDetails(newPath)
    this.path = newPath
    this.directory = details.directory
    this.fullFilename = details.fullFilename
    this.filename = details.filename
    this.suffix = details.suffix
  }

  static createTemporary(path: string): UserFile {
    return new UserFile(path, Date.now(), -1)
  }

  get isTemporary() {
    return this.size === -1
  }

  get isPersisted() {
    return !this.isTemporary
  }

  get key(): string {
    return this.path
  }

  get isLoaded() {
    return this.content !== null
  }

  get isModified() {
    return this.content !== this.originalContent
  }

  /**
   * Loads the file content from the remote storage.
   */
  async load({
    force = false,
  }: { force?: boolean } = {}): Promise<LoadedUserFile> {
    if (this.isTemporary || (!force && this.isLoaded))
      return this as LoadedUserFile

    this.isLoading = true
    try {
      this.content = await readUserFileContent(this.path)
      this.originalContent = this.content
    } finally {
      this.isLoading = false
    }
    return this as LoadedUserFile
  }

  /**
   * Unloads the file content from memory
   */
  unload(): void {
    this.content = null
    this.originalContent = null
    this.isLoading = false
  }

  async saveAs(newPath: string): Promise<UserFile> {
    const tempFile = this.isTemporary ? this : UserFile.createTemporary(newPath)
    tempFile.content = this.content
    await tempFile.save()
    return tempFile
  }

  /**
   * Saves the file to the remote storage.
   * @param force Whether to force the save even if the file is not modified.
   */
  async save({
    force = false,
    overwrite = this.isPersisted,
  }: UserFileSaveOptions = {}): Promise<UserFile> {
    if (this.isPersisted && !this.isModified && !force) return this

    const resp = await api.storeUserData(this.path, this.content, {
      overwrite,
      throwOnError: true,
      full_info: true,
      reportConflict: false,
    })

    // Note: Backend supports full_info=true feature after
    // https://github.com/comfyanonymous/ComfyUI/pull/5446
    const updatedFile = (await resp.json()) as string | UserDataFullInfo
    if (typeof updatedFile === 'object') {
      this.lastModified = normalizeTimestamp(updatedFile.modified)
      this.size = updatedFile.size
    }
    this.originalContent = this.content
    return this
  }

  async delete(): Promise<void> {
    if (this.isTemporary) return

    const resp = await api.deleteUserData(this.path)
    if (resp.status !== 204) {
      throw new UserFileRequestError('delete', resp.status, resp.statusText)
    }
  }

  async rename(newPath: string): Promise<UserFile> {
    if (this.isTemporary) {
      this.updatePath(newPath)
      return this
    }

    const resp = await api.moveUserData(this.path, newPath)
    if (resp.status !== 200) {
      throw new UserFileRequestError('rename', resp.status, resp.statusText)
    }
    this.updatePath(newPath)
    // Note: Backend supports full_info=true feature after
    // https://github.com/comfyanonymous/ComfyUI/pull/5446
    const updatedFile = (await resp.json()) as string | UserDataFullInfo
    if (typeof updatedFile === 'object') {
      this.lastModified = normalizeTimestamp(updatedFile.modified)
      this.size = updatedFile.size
    }
    return this
  }
}

interface LoadedUserFile extends UserFile {
  isLoaded: true
  originalContent: string
  content: string
}
