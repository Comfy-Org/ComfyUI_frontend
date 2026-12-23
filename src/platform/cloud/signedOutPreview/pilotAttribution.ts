import { z } from 'zod'

const assignment = z.object({
  pilot_id: z.literal('seedance'),
  pilot_assignment_id: z.uuid(),
  pilot_arm: z.enum(['cloud', 'hub']),
  pilot_device: z.enum(['Desktop', 'Mobile', 'Tablet', 'Unknown']).optional(),
  pilot_qa: z.literal('1').optional(),
})

export function pilotSignupAttribution(location: Location) {
  if (location.pathname !== '/cloud/signup') return
  const params = new URLSearchParams(location.search)
  const result = assignment.safeParse(Object.fromEntries(params))
  if (result.success) return result.data
}
