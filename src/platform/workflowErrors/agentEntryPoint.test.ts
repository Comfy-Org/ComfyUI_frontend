import { describe, expect, it } from 'vitest'

import { buildEntryPointContext } from './agentEntryPoint'

describe('buildEntryPointContext', () => {
  it.for([
    { entryPoint: 'job_failure', category: 'execution_failure' },
    { entryPoint: 'node_search', category: 'search_no_results' },
    { entryPoint: 'template_search', category: 'search_no_results' },
    { entryPoint: 'model_search', category: 'search_no_results' },
    { entryPoint: 'download_failure', category: 'download_failure' },
  ] as const)(
    'files $entryPoint problems as $category and counts them',
    ({ entryPoint, category }) => {
      const context = buildEntryPointContext(entryPoint, {
        label: 'Label',
        problems: [{ message: 'one' }, { message: 'two', jobId: 'job-1' }],
      })

      expect(context).toEqual({
        entryPoint,
        label: 'Label',
        count: 2,
        problems: [
          { category, message: 'one' },
          { category, message: 'two', jobId: 'job-1' },
        ],
      })
    },
  )
})
