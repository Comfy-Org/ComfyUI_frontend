import { z } from 'zod'

export const wireCents = z.number().int().safe()
