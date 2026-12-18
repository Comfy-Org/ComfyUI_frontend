import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { z } from 'zod'

import {
  V4_MIGRATION,
  VERSION_NAMES
} from '../src/platform/nodeApi/versionNames'
import { catalogRanges } from './sdk-release-plan'

const mainPackageSchema = z.object({
  name: z.string(),
  version: z.string(),
  repository: z.string(),
  homepage: z.string(),
  license: z.string(),
  dependencies: z.object({ vue: z.string(), zod: z.string() })
})

const versionedPackageSchema = z.object({ version: z.string() })

const require = createRequire(import.meta.url)
const mainPackage = mainPackageSchema.parse(
  JSON.parse(fs.readFileSync('./package.json', 'utf8'))
)
const desktopBridgeTypesPackage = versionedPackageSchema.parse(
  JSON.parse(
    fs.readFileSync(
      require.resolve('@comfyorg/comfyui-desktop-bridge-types/package.json'),
      'utf8'
    )
  )
)
const catalog = catalogRanges(fs.readFileSync('./pnpm-workspace.yaml', 'utf8'))

function publishedRange(name: string, range: string) {
  if (range !== 'catalog:') return range
  const catalogRange = catalog.get(name)
  if (!catalogRange)
    throw new Error(`pnpm-workspace.yaml has no catalog entry for ${name}`)
  return catalogRange
}

const typesPackage = {
  name: `${mainPackage.name}-types`,
  version: mainPackage.version,
  types: './index.d.ts',
  files: ['index.d.ts', 'api/*.d.ts'],
  publishConfig: {
    access: 'public'
  },
  repository: mainPackage.repository,
  homepage: mainPackage.homepage,
  description: `TypeScript definitions for ${mainPackage.name}`,
  license: mainPackage.license,
  dependencies: {
    '@comfyorg/comfyui-desktop-bridge-types': desktopBridgeTypesPackage.version
  },
  peerDependencies: {
    vue: publishedRange('vue', mainPackage.dependencies.vue),
    zod: publishedRange('zod', mainPackage.dependencies.zod)
  }
}

const distDir = './dist'
fs.mkdirSync(distDir, { recursive: true })
fs.writeFileSync(
  path.join(distDir, 'package.json'),
  JSON.stringify(typesPackage, null, 2)
)

const apiDir = path.join(distDir, 'api')
fs.mkdirSync(apiDir, { recursive: true })
for (const name of VERSION_NAMES) {
  fs.writeFileSync(
    path.join(apiDir, `${name}.d.ts`),
    `import type { ${name} } from '../index'\n\nexport declare const comfy: ${name}.Comfy\n`
  )
}

fs.writeFileSync(
  path.join(apiDir, `${V4_MIGRATION}.d.ts`),
  `import type { V4Migration } from '../index'

/** @deprecated Outside the official API. Rewrite dependent code before moving past V4. */
export declare const ${V4_MIGRATION}: V4Migration
`
)
