import { describe, expect, it } from 'vitest'

import {
  createPostHogBeforeSend,
  createPostHogInviteTokenScrub,
} from './piiUtil'

describe('createPostHogBeforeSend', () => {
  const beforeSend = createPostHogBeforeSend()

  it('returns null for null input', () => {
    expect(beforeSend(null)).toBeNull()
  })

  it('strips all PII keys from properties, $set, and $set_once', () => {
    const event = {
      properties: {
        email: 'a@example.com',
        prompt: 'hello',
        user_email: 'b@example.com',
        $email: 'c@example.com',
        method: 'google',
      },
      $set: {
        email: 'd@example.com',
        user_email: 'e@example.com',
        $email: 'f@example.com',
        name: 'keep me',
      },
      $set_once: {
        email: 'g@example.com',
        plan: 'free',
      },
    }

    const result = beforeSend(event)!

    expect(result.properties).not.toHaveProperty('email')
    expect(result.properties).not.toHaveProperty('prompt')
    expect(result.properties).not.toHaveProperty('user_email')
    expect(result.properties).not.toHaveProperty('$email')
    expect(result.properties).toHaveProperty('method', 'google')

    expect(result).not.toHaveProperty('$set.email')
    expect(result).not.toHaveProperty('$set.user_email')
    expect(result).not.toHaveProperty('$set.$email')
    expect(result).toHaveProperty('$set.name', 'keep me')

    expect(result).not.toHaveProperty('$set_once.email')
    expect(result).toHaveProperty('$set_once.plan', 'free')
  })

  it('handles missing property bags gracefully', () => {
    const event = { properties: { email: 'a@example.com', safe: true } }
    const result = beforeSend(event)!
    expect(result.properties).not.toHaveProperty('email')
    expect(result.properties).toHaveProperty('safe', true)
    expect(result).not.toHaveProperty('$set')
    expect(result).not.toHaveProperty('$set_once')
  })
})

describe('createPostHogInviteTokenScrub', () => {
  it('keeps the heatmap points of pages whose URLs differ only by token', () => {
    const page = 'https://a.example/login'
    const event = {
      properties: {
        $heatmap_data: {
          [`${page}?invite=abc`]: [{ x: 1 }, { x: 2 }],
          [`${page}?invite=def`]: [{ x: 3 }],
          [page]: [{ x: 4 }],
        },
      },
    }

    expect(createPostHogInviteTokenScrub()(event)).toEqual({
      properties: {
        $heatmap_data: {
          [`${page}?invite=[redacted]`]: [{ x: 1 }, { x: 2 }, { x: 3 }],
          [page]: [{ x: 4 }],
        },
      },
    })
  })
})
