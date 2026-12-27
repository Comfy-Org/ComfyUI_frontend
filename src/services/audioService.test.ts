import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { api } from '@/scripts/api'
import { useAudioService } from '@/services/audioService'

const mockRegister = vi.hoisted(() => vi.fn())
const mockConnect = vi.hoisted(() => vi.fn())

vi.mock(import('extendable-media-recorder'), () => ({
  register: mockRegister,
}))

vi.mock(import('extendable-media-recorder-wav-encoder'), () => ({
  connect: mockConnect,
}))

vi.mock(import('@/scripts/api'))

describe('useAudioService', () => {
  let service: ReturnType<typeof useAudioService>

  const mockBlob = new Blob(['test audio data'], { type: 'audio/wav' })
  const mockUploadResponse = {
    name: 'test-audio-123.wav',
  }

  beforeEach(() => {
    mockConnect.mockResolvedValue('mock-encoder')
    mockRegister.mockResolvedValue(undefined)
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response(JSON.stringify(mockUploadResponse), { status: 200 }),
    )

    service = useAudioService()
  })

  describe('registerWavEncoder', () => {
    let registerWavEncoder: ReturnType<
      typeof useAudioService
    >['registerWavEncoder']

    beforeEach(async () => {
      vi.resetModules()
      const freshModule = await import('@/services/audioService')
      registerWavEncoder = freshModule.useAudioService().registerWavEncoder
    })

    it('registers the WAV encoder on the first call and reuses it afterwards', async () => {
      await registerWavEncoder()

      expect(mockConnect).toHaveBeenCalledTimes(1)
      expect(mockRegister).toHaveBeenCalledExactlyOnceWith('mock-encoder')

      await registerWavEncoder()

      expect(mockConnect).toHaveBeenCalledTimes(1)
      expect(mockRegister).toHaveBeenCalledTimes(1)
    })

    it('treats an encoder that is already stored as registered', async () => {
      mockRegister.mockRejectedValueOnce(
        new Error(
          'There is already an encoder stored which handles exactly the same mime types.',
        ),
      )

      await registerWavEncoder()

      expect(mockRegister).toHaveBeenCalledExactlyOnceWith('mock-encoder')
      expect(console.error).not.toHaveBeenCalled()

      await registerWavEncoder()

      expect(mockRegister).toHaveBeenCalledTimes(1)
    })

    it('reports a registration failure and retries on the next call', async () => {
      const failure = new Error('Encoder worker failed to start')
      mockRegister.mockRejectedValueOnce(failure)

      await registerWavEncoder()

      expect(console.error).toHaveBeenCalledExactlyOnceWith(
        'Audio Service Error (encoder):',
        'Failed to register WAV encoder',
        failure,
      )

      await registerWavEncoder()
      await registerWavEncoder()

      expect(mockConnect).toHaveBeenCalledTimes(2)
      expect(mockRegister).toHaveBeenCalledTimes(2)
    })

    it('sends an encoder registration failure to telemetry', async () => {
      const { reportError } = await import('@comfyorg/telemetry/reportError')
      const failure = new DOMException('Not allowed by CSP', 'SecurityError')
      mockRegister.mockRejectedValueOnce(failure)

      await registerWavEncoder()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        failure,
        expect.objectContaining({
          surface: 'assets',
          errorType: 'failure_registering_audio_encoder',
          level: 'error',
        }),
      )
    })

    it('does not send an already-stored encoder to telemetry', async () => {
      const { reportError } = await import('@comfyorg/telemetry/reportError')
      mockRegister.mockRejectedValueOnce(
        new Error(
          'There is already an encoder stored which handles exactly the same mime types.',
        ),
      )

      await registerWavEncoder()

      expect(reportError).not.toHaveBeenCalled()
    })
  })

  describe('stopAllTracks', () => {
    it('should stop all tracks in a stream', () => {
      const mockTrack1 = { stop: vi.fn() }
      const mockTrack2 = { stop: vi.fn() }
      const mockStream = {
        getTracks: vi.fn().mockReturnValue([mockTrack1, mockTrack2]),
      } as Partial<MediaStream> as MediaStream

      service.stopAllTracks(mockStream)

      expect(mockStream.getTracks).toHaveBeenCalledTimes(1)
      expect(mockTrack1.stop).toHaveBeenCalledTimes(1)
      expect(mockTrack2.stop).toHaveBeenCalledTimes(1)
    })

    it('should handle null stream gracefully', () => {
      expect(() => service.stopAllTracks(null)).not.toThrow()
    })

    it('should handle stream with no tracks', () => {
      const mockStream = {
        getTracks: vi.fn().mockReturnValue([]),
      } as Partial<MediaStream> as MediaStream

      expect(() => service.stopAllTracks(mockStream)).not.toThrow()
      expect(mockStream.getTracks).toHaveBeenCalledTimes(1)
    })

    it('should handle tracks that throw on stop', () => {
      const mockTrack1 = { stop: vi.fn() }
      const mockTrack2 = {
        stop: vi.fn().mockImplementation(() => {
          throw new Error('Stop failed')
        }),
      }
      const mockStream = {
        getTracks: vi.fn().mockReturnValue([mockTrack1, mockTrack2]),
      } as Partial<MediaStream> as MediaStream

      expect(() => service.stopAllTracks(mockStream)).toThrow()
      expect(mockTrack1.stop).toHaveBeenCalledTimes(1)
      expect(mockTrack2.stop).toHaveBeenCalledTimes(1)
    })
  })

  describe('convertBlobToFileAndSubmit', () => {
    it('should convert blob to file and upload successfully', async () => {
      const result = await service.convertBlobToFileAndSubmit(mockBlob)

      expect(api.fetchApi).toHaveBeenCalledWith('/upload/image', {
        method: 'POST',
        body: expect.any(FormData),
      })

      expect(result).toBe('audio/test-audio-123.wav [temp]')
    })

    it('should create file with correct name and type', async () => {
      const mockTimestamp = 1640995200000
      vi.spyOn(Date, 'now').mockReturnValue(mockTimestamp)

      await service.convertBlobToFileAndSubmit(mockBlob)

      const requestBody = vi.mocked(api.fetchApi).mock.calls[0][1]?.body
      assert.instanceOf(requestBody, FormData)
      const uploadedFile = requestBody.get('image')
      assert.instanceOf(uploadedFile, File)

      expect(uploadedFile).toBeInstanceOf(File)
      expect(uploadedFile.name).toBe(`recording-${mockTimestamp}.wav`)
      expect(uploadedFile.type).toBe('audio/wav')
    })

    it('should set correct form data fields', async () => {
      await service.convertBlobToFileAndSubmit(mockBlob)

      const requestBody = vi.mocked(api.fetchApi).mock.calls[0][1]?.body
      assert.instanceOf(requestBody, FormData)

      expect(requestBody.get('subfolder')).toBe('audio')
      expect(requestBody.get('type')).toBe('temp')
      expect(requestBody.get('image')).toBeInstanceOf(File)
    })

    it('should handle blob with different type', async () => {
      const customBlob = new Blob(['test'], { type: 'audio/ogg' })

      await service.convertBlobToFileAndSubmit(customBlob)

      const requestBody = vi.mocked(api.fetchApi).mock.calls[0][1]?.body
      assert.instanceOf(requestBody, FormData)
      const uploadedFile = requestBody.get('image')
      assert.instanceOf(uploadedFile, File)

      expect(uploadedFile.type).toBe('audio/ogg')
    })

    it('should handle blob with no type', async () => {
      const customBlob = new Blob(['test'])

      await service.convertBlobToFileAndSubmit(customBlob)

      const requestBody = vi.mocked(api.fetchApi).mock.calls[0][1]?.body
      assert.instanceOf(requestBody, FormData)
      const uploadedFile = requestBody.get('image')
      assert.instanceOf(uploadedFile, File)

      expect(uploadedFile.type).toBe('audio/wav') // Should default to audio/wav
    })

    it('should handle upload failure with error status', async () => {
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        new Response(null, {
          status: 500,
          statusText: 'Internal Server Error',
        }),
      )

      await expect(
        service.convertBlobToFileAndSubmit(mockBlob),
      ).rejects.toThrow(
        'Error uploading temp file: 500 - Internal Server Error',
      )

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'warning',
          title: 'Upload failed: 500 - Internal Server Error',
        }),
      ])
    })

    it('should handle network errors', async () => {
      const networkError = new Error('Network Error')
      vi.mocked(api.fetchApi).mockRejectedValueOnce(networkError)

      await expect(
        service.convertBlobToFileAndSubmit(mockBlob),
      ).rejects.toThrow('Network Error')
    })

    it('should handle different status codes', async () => {
      const testCases = [
        { status: 400, statusText: 'Bad Request' },
        { status: 403, statusText: 'Forbidden' },
        { status: 404, statusText: 'Not Found' },
        { status: 413, statusText: 'Payload Too Large' },
      ]

      for (const testCase of testCases) {
        vi.mocked(api.fetchApi).mockResolvedValueOnce(
          new Response(null, testCase),
        )

        await expect(
          service.convertBlobToFileAndSubmit(mockBlob),
        ).rejects.toThrow(
          `Error uploading temp file: ${testCase.status} - ${testCase.statusText}`,
        )

        expect(useToast().toasts.at(-1)).toEqual(
          expect.objectContaining({
            kind: 'warning',
            title: `Upload failed: ${testCase.status} - ${testCase.statusText}`,
          }),
        )
      }
    })

    it('should handle malformed response JSON', async () => {
      const response = new Response()
      vi.spyOn(response, 'json').mockRejectedValue(new Error('Invalid JSON'))
      vi.mocked(api.fetchApi).mockResolvedValueOnce(response)

      await expect(
        service.convertBlobToFileAndSubmit(mockBlob),
      ).rejects.toThrow('Invalid JSON')
    })

    it('should handle empty response', async () => {
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        new Response(JSON.stringify({}), { status: 200 }),
      )

      const result = await service.convertBlobToFileAndSubmit(mockBlob)

      expect(result).toBe('audio/undefined [temp]')
    })
  })

  describe('edge cases', () => {
    it('should handle very large blobs', async () => {
      const largeData = 'a'.repeat(1000000)
      const largeBlob = new Blob([largeData], { type: 'audio/wav' })

      const result = await service.convertBlobToFileAndSubmit(largeBlob)

      expect(result).toBe('audio/test-audio-123.wav [temp]')
      expect(api.fetchApi).toHaveBeenCalledTimes(1)
    })

    it('should handle empty blob', async () => {
      const emptyBlob = new Blob([], { type: 'audio/wav' })

      const result = await service.convertBlobToFileAndSubmit(emptyBlob)

      expect(result).toBe('audio/test-audio-123.wav [temp]')
    })
  })
})
