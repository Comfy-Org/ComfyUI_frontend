import type { fetchHistoryPage as RealFetchHistoryPage } from '@comfyorg/api-client/jobs/fetchJobs'
import { vi } from 'vitest'

export const fetchHistoryPage = vi.fn<typeof RealFetchHistoryPage>()
