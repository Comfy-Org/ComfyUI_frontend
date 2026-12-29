import { z } from 'zod'

const text = z.string().trim().min(1)

const uniqueList = <T extends z.ZodString>(item: T, minimum = 0) =>
  z
    .array(item)
    .min(minimum)
    .refine((items) => new Set(items).size === items.length, {
      message: 'must not contain duplicates',
    })

const sourcePath = z
  .string()
  .regex(
    /^(?:(?:src|(?:packages|tools)\/[^/*?[\]{}]+\/src)\/[^*?[\]{}]+?(?:\/\*\*)?|(?:packages|tools)\/[^/*?[\]{}]+\/src\/\*\*)$/,
    'must be a file or a directory ending in /** under src/, packages/<name>/src/ or tools/<name>/src/',
  )

export const domainRecordSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    capability: text,
    description: text,
    modules: z.array(z.object({ path: sourcePath }).strict()).min(1),
    publicEntryPoints: uniqueList(sourcePath),
    publicExcludes: uniqueList(sourcePath).default([]),
    characterizationScenarios: z
      .array(z.object({ name: text, checks: uniqueList(text, 1) }).strict())
      .default([]),
    adrs: uniqueList(z.string().regex(/^docs\/adr\/[^/]+\.md$/)).default([]),
    compatibilityPromises: uniqueList(text).default([]),
    deepImports: z.enum(['enforced', 'inventory']),
  })
  .strict()

export const exceptionLedgerSchema = z
  .object({
    exceptions: z.array(
      z
        .object({
          id: z.string().regex(/^DDD-EX-\d{3}$/),
          owner: z.string().regex(/^@\S+$/),
          rationale: text,
          sunset: z.iso.date(),
          removalCriteria: text,
          exactFingerprints: uniqueList(text, 1),
        })
        .strict(),
    ),
  })
  .strict()

export type DomainRecord = z.infer<typeof domainRecordSchema>
export type ArchitectureException = z.infer<
  typeof exceptionLedgerSchema
>['exceptions'][number]
