import { fireEvent, render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'

import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useSettingStore } from '@/platform/settings/settingStore'

import ResultVideo from './ResultVideo.vue'

function setVhsAdvancedPreviews(enabled: boolean) {
  const extensionStore = useExtensionStore()
  vi.mocked(extensionStore.isExtensionInstalled).mockReturnValue(enabled)
  vi.mocked(extensionStore.isExtensionEnabled).mockReturnValue(enabled)
  vi.mocked(useSettingStore().get).mockImplementation((key) =>
    key === 'VHS.AdvancedPreviews' && enabled ? 'Always' : undefined
  )
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { g: { videoFailedToLoad: 'Video failed to load' } } }
})

function renderVideo(result: AugmentedResultItem) {
  render(ResultVideo, {
    props: { result },
    global: { plugins: [i18n] }
  })
  return screen.getByTestId('result-video-source')
}

function stubLoad() {
  return vi
    .spyOn(HTMLMediaElement.prototype, 'load')
    .mockImplementation(() => {})
}

const jobOutput: AugmentedResultItem = {
  filename: 'clip_00001_.mp4',
  subfolder: '',
  type: 'output',
  nodeId: '3',
  mediaType: 'video'
}

const agentOutput: AugmentedResultItem = {
  ...jobOutput,
  url: '/api/view?filename=clip_00001_.mp4&subfolder=&type=output'
}

const assetPanelItem: AugmentedResultItem = {
  ...jobOutput,
  filename: 'QATEST_c45_00002_.mp4',
  url: '/api/view?filename=blake3%3Aabc&type=output',
  filenameIsDisplayName: true
}

describe('ResultVideo', () => {
  beforeEach(() => {
    setVhsAdvancedPreviews(false)
  })

  it('plays the resolved url of an item that carries one', () => {
    expect(renderVideo(assetPanelItem).getAttribute('src')).toBe(
      assetPanelItem.url
    )
  })

  it('plays the resolved url of a display-name item with VHS previews on', () => {
    setVhsAdvancedPreviews(true)

    const source = renderVideo(assetPanelItem)

    expect(source.getAttribute('src')).toBe(assetPanelItem.url)
    expect(source.getAttribute('type')).toBe('video/mp4')
  })

  it('falls back to the VHS preview when the url is empty', () => {
    setVhsAdvancedPreviews(true)

    expect(
      renderVideo({ ...assetPanelItem, url: '' }).getAttribute('src')
    ).toMatch(/^\/api\/viewvideo\?/)
  })

  it('keeps the VHS preview when the filename is a file name', () => {
    setVhsAdvancedPreviews(true)

    expect(
      renderVideo({
        ...assetPanelItem,
        filenameIsDisplayName: false
      }).getAttribute('src')
    ).toMatch(/^\/api\/viewvideo\?filename=QATEST_c45_00002_\.mp4&/)
  })

  it('uses the VHS advanced preview for a job output without a url', () => {
    setVhsAdvancedPreviews(true)

    const source = renderVideo(jobOutput)

    expect(source.getAttribute('src')).toMatch(
      /^\/api\/viewvideo\?filename=clip_00001_\.mp4&/
    )
    expect(source.getAttribute('type')).toBe('video/webm')
  })

  it('uses /view for a job output when VHS advanced previews are off', () => {
    expect(renderVideo(jobOutput).getAttribute('src')).toMatch(
      /^\/api\/view\?filename=clip_00001_\.mp4&/
    )
  })

  it('falls back to the item url when the VHS preview fails to load', async () => {
    setVhsAdvancedPreviews(true)
    const load = stubLoad()

    const source = renderVideo(agentOutput)
    expect(source.getAttribute('src')).toMatch(/^\/api\/viewvideo\?/)

    await fireEvent.error(source)

    expect(source.getAttribute('src')).toBe(agentOutput.url)
    expect(source.getAttribute('type')).toBe('video/mp4')
    expect(load).toHaveBeenCalledOnce()
  })

  it('falls back when the video element itself reports the error', async () => {
    setVhsAdvancedPreviews(true)
    const load = stubLoad()

    const source = renderVideo(agentOutput)
    await fireEvent.error(screen.getByTestId('result-video'))

    expect(source.getAttribute('src')).toBe(agentOutput.url)
    expect(load).toHaveBeenCalledOnce()
  })

  it('keeps the failed VHS preview when there is nothing to fall back to', async () => {
    setVhsAdvancedPreviews(true)

    const source = renderVideo({ ...jobOutput, filename: '' })
    const before = source.getAttribute('src')
    await fireEvent.error(source)

    expect(source.getAttribute('src')).toBe(before)
  })
})
