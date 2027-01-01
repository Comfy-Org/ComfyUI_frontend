import { describe, expect, it, vi } from 'vitest'

import {
  rateLimitedLoadReporting,
  UserFile,
  UserFileRequestError,
} from '@/platform/workflow/management/stores/userFile'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

describe('UserFile', () => {
  describe('load', () => {
    it('should load file content', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      vi.mocked(api.getUserData).mockResolvedValue({
        status: 200,
        text: () => Promise.resolve('file content'),
      } as Response)

      await file.load()

      expect(file.content).toBe('file content')
      expect(file.originalContent).toBe('file content')
      expect(file.isLoading).toBe(false)
      expect(file.isLoaded).toBe(true)
    })

    it('should throw error on failed load', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      vi.mocked(api.getUserData).mockResolvedValue({
        status: 404,
        statusText: 'Not Found',
      } as Response)

      await expect(file.load()).rejects.toThrow(
        'Failed to load file: 404 Not Found',
      )
    })

    it('clears the loading flag and keeps the status when the load fails', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      vi.mocked(api.getUserData).mockResolvedValue(
        new Response(null, { status: 401, statusText: 'Unauthorized' }),
      )

      const error = await file.load().catch((e: unknown) => e)

      expect(error).toBeInstanceOf(UserFileRequestError)
      expect(error).toMatchObject({ action: 'load', status: 401 })
      expect(file.isLoading).toBe(false)
    })
  })

  describe('save', () => {
    it('should save modified file', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      file.content = 'modified content'
      file.originalContent = 'original content'
      vi.mocked(api.storeUserData).mockResolvedValue({
        status: 200,
        json: () => Promise.resolve({ modified: 456, size: 200 }),
      } as Response)

      await file.save()

      expect(api.storeUserData).toHaveBeenCalledWith(
        'file1.txt',
        'modified content',
        {
          throwOnError: true,
          full_info: true,
          overwrite: true,
          reportConflict: false,
        },
      )
      expect(file.lastModified).toBe(456)
      expect(file.size).toBe(200)
    })

    it('overwrites from a temporary file when asked to', async () => {
      const file = UserFile.createTemporary('file1.txt')
      file.content = 'content'
      vi.mocked(api.storeUserData).mockResolvedValue(
        Response.json({ modified: 456, size: 200 }),
      )

      await file.save({ overwrite: true })

      expect(api.storeUserData).toHaveBeenCalledWith(
        'file1.txt',
        'content',
        expect.objectContaining({ overwrite: true }),
      )
    })

    it('should not save unmodified file', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      file.content = 'content'
      file.originalContent = 'content'

      await file.save()

      expect(api.storeUserData).not.toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('should delete file', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      vi.mocked(api.deleteUserData).mockResolvedValue({
        status: 204,
      } as Response)

      await file.delete()

      expect(api.deleteUserData).toHaveBeenCalledWith('file1.txt')
    })

    it('throws a typed error with the status and no file name when refused', async () => {
      const file = new UserFile('workflows/secret name.json', 123, 100)
      vi.mocked(api.deleteUserData).mockResolvedValue(
        new Response(null, { status: 401, statusText: 'Unauthorized' }),
      )

      const error = await file.delete().catch((e: unknown) => e)

      expect(error).toBeInstanceOf(UserFileRequestError)
      expect(error).toMatchObject({
        action: 'delete',
        status: 401,
        message: 'Failed to delete file: 401 Unauthorized',
      })
    })
  })

  describe('rename', () => {
    it('should rename file', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      vi.mocked(api.moveUserData).mockResolvedValue({
        status: 200,
        json: () => Promise.resolve({ modified: 456, size: 200 }),
      } as Response)

      await file.rename('newfile.txt')

      expect(api.moveUserData).toHaveBeenCalledWith('file1.txt', 'newfile.txt')
      expect(file.path).toBe('newfile.txt')
      expect(file.lastModified).toBe(456)
      expect(file.size).toBe(200)
    })

    it('throws a typed error and keeps the old path when refused', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      vi.mocked(api.moveUserData).mockResolvedValue(
        new Response(null, { status: 401, statusText: 'Unauthorized' }),
      )

      const error = await file.rename('newfile.txt').catch((e: unknown) => e)

      expect(error).toMatchObject({
        action: 'rename',
        status: 401,
        message: 'Failed to rename file: 401 Unauthorized',
      })
      expect(file.path).toBe('file1.txt')
    })
  })

  describe('saveAs', () => {
    it('should save file with new path', async () => {
      const file = new UserFile('file1.txt', 123, 100)
      file.content = 'file content'
      vi.mocked(api.storeUserData).mockResolvedValue({
        status: 200,
        json: () => Promise.resolve({ modified: 456, size: 200 }),
      } as Response)

      const newFile = await file.saveAs('newfile.txt')

      expect(api.storeUserData).toHaveBeenCalledWith(
        'newfile.txt',
        'file content',
        // SaveAs should create a new temporary file, which will mean
        // overwrite is false
        {
          throwOnError: true,
          full_info: true,
          overwrite: false,
          reportConflict: false,
        },
      )
      expect(newFile).toBeInstanceOf(UserFile)
      expect(newFile.path).toBe('newfile.txt')
      expect(newFile.lastModified).toBe(456)
      expect(newFile.size).toBe(200)
      expect(newFile.content).toBe('file content')
    })
  })
})

describe('rateLimitedLoadReporting', () => {
  it('keeps a load rate-limited after retries (429) out of Sentry', () => {
    expect(
      rateLimitedLoadReporting(
        new UserFileRequestError('load', 429, 'Too Many Requests'),
      ),
    ).toEqual({ sentryMode: 'never' })
  })

  it.for([
    {
      name: 'a 500 load',
      error: new UserFileRequestError('load', 500, 'Internal Server Error'),
    },
    {
      name: 'a 429 delete',
      error: new UserFileRequestError('delete', 429, 'Too Many Requests'),
    },
    { name: 'a plain error', error: new Error('offline') },
  ])('keeps $name on the default reporting', ({ error }) => {
    expect(rateLimitedLoadReporting(error)).toEqual({})
  })
})
