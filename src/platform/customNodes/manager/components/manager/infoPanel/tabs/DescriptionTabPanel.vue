<template>
  <div>
    <ModelInfoField :label="t('g.description')">
      <MarkdownText
        v-if="nodePack.description"
        :text="nodePack.description"
        class="text-muted-foreground"
      />
      <span v-else class="text-muted-foreground italic">
        {{ t('manager.noDescription') }}
      </span>
    </ModelInfoField>
    <ModelInfoField v-if="safeRepositoryHref" :label="t('manager.repository')">
      <a
        :href="safeRepositoryHref"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 text-muted-foreground no-underline transition-colors hover:text-foreground"
      >
        <i
          v-if="isGitHubLink(safeRepositoryHref)"
          class="icon-[lucide--github]"
        />
        <span class="break-all">{{ safeRepositoryHref }}</span>
        <i class="icon-[lucide--external-link]" />
      </a>
    </ModelInfoField>
    <ModelInfoField v-if="licenseInfo" :label="t('manager.license')">
      <a
        v-if="safeLicenseHref"
        :href="safeLicenseHref"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 text-muted-foreground no-underline transition-colors hover:text-foreground"
      >
        <span class="break-all">{{ licenseInfo.text }}</span>
        <i class="icon-[lucide--external-link]" />
      </a>
      <span v-else class="break-all text-muted-foreground">
        {{ licenseInfo.text }}
      </span>
    </ModelInfoField>
    <ModelInfoField
      v-if="nodePack.latest_version?.dependencies?.length"
      :label="t('manager.dependencies')"
    >
      <div
        v-for="(dep, index) in nodePack.latest_version.dependencies"
        :key="index"
        class="wrap-break-word text-muted-foreground"
      >
        {{ dep }}
      </div>
    </ModelInfoField>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ModelInfoField from '@comfyorg/design-system/field/ModelInfoField'
import type { components } from '@/types/comfyRegistryTypes'
import { isSafeExternalUrl } from '@/utils/urlSafety'
import MarkdownText from '@comfyorg/design-system/common/MarkdownText'

const { t } = useI18n()

const { nodePack } = defineProps<{
  nodePack: components['schemas']['Node']
}>()

const safeRepositoryHref = computed<string | undefined>(() =>
  nodePack.repository && isSafeExternalUrl(nodePack.repository)
    ? nodePack.repository
    : undefined,
)

const isGitHubLink = (url: string): boolean => url.includes('github.com')

const isLicenseFile = (filename: string): boolean => {
  const licensePattern = /^license(\.md|\.txt)?$/i
  return licensePattern.test(filename)
}

const extractBaseRepoUrl = (repoUrl: string): string => {
  const githubRepoPattern = /^(https?:\/\/github\.com\/[^/]+\/[^/]+)/i
  const match = repoUrl.match(githubRepoPattern)
  return match ? match[1] : repoUrl
}

const createLicenseUrl = (filename: string, repoUrl: string): string => {
  if (!repoUrl || !filename) return ''

  const licenseFile = isLicenseFile(filename) ? filename : 'LICENSE'
  const baseRepoUrl = extractBaseRepoUrl(repoUrl)
  return `${baseRepoUrl}/blob/main/${licenseFile}`
}

interface LicenseObject {
  file?: string
  text?: string
}

const parseLicenseObject = (
  licenseObj: LicenseObject,
): { text: string; isSafeUrl: boolean } => {
  const licenseFile = licenseObj.file || licenseObj.text

  if (
    typeof licenseFile === 'string' &&
    isLicenseFile(licenseFile) &&
    nodePack.repository
  ) {
    const url = createLicenseUrl(licenseFile, nodePack.repository)
    return {
      text: url,
      isSafeUrl: !!url && isSafeExternalUrl(url),
    }
  } else if (licenseObj.text) {
    return {
      text: licenseObj.text,
      isSafeUrl: false,
    }
  } else if (typeof licenseFile === 'string') {
    return {
      text: licenseFile,
      isSafeUrl: false,
    }
  }
  return {
    text: JSON.stringify(licenseObj),
    isSafeUrl: false,
  }
}

const formatLicense = (
  license: string,
): { text: string; isSafeUrl: boolean } | null => {
  if (license === '{}') return null

  try {
    const licenseObj = JSON.parse(license)
    if (Object.keys(licenseObj).length === 0) {
      return null
    }
    return parseLicenseObject(licenseObj)
  } catch (e) {
    if (isLicenseFile(license) && nodePack.repository) {
      const url = createLicenseUrl(license, nodePack.repository)
      return {
        text: url,
        isSafeUrl: !!url && isSafeExternalUrl(url),
      }
    }
    return {
      text: license,
      isSafeUrl: false,
    }
  }
}

const licenseInfo = computed(() => {
  if (!nodePack.license) return null
  return formatLicense(nodePack.license)
})

const safeLicenseHref = computed<string | undefined>(() =>
  licenseInfo.value?.isSafeUrl ? licenseInfo.value.text : undefined,
)
</script>
