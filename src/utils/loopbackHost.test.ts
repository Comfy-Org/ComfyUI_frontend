import { describe, expect, it } from 'vitest'

import { isLoopbackHost, normalizeHost } from '@/utils/loopbackHost'

describe('loopbackHost utils', () => {
  describe('normalizeHost', () => {
    it.for([
      ['LOCALHOST', 'localhost'],
      ['localhost.', 'localhost'], // trims trailing dot
      ['localhost:5173', 'localhost'], // strips :port
      ['127.0.0.1:5173', '127.0.0.1'], // strips :port
      ['[::1]:5173', '::1'], // strips brackets + :port
      ['[::1]', '::1'], // strips brackets
      ['::1', '::1'], // leaves plain IPv6
      ['  [::1]  ', '::1'], // trims whitespace
      ['APP.LOCALHOST', 'app.localhost'], // lowercases
      ['example.com.', 'example.com'], // trims trailing dot
      ['[2001:db8::1]:8443', '2001:db8::1'], // IPv6 with brackets+port
      ['2001:db8::1', '2001:db8::1'], // plain IPv6 stays
    ])('normalizeHost(%o) -> %o', ([input, expected]) => {
      expect(normalizeHost(input)).toBe(expected)
    })

    it('does not strip non-numeric suffixes (not a port pattern)', () => {
      expect(normalizeHost('example.com:abc')).toBe('example.com:abc')
      expect(normalizeHost('127.0.0.1:abc')).toBe('127.0.0.1:abc')
    })
  })

  describe('isLoopbackHost', () => {
    it.for([
      'localhost',
      'LOCALHOST',
      'localhost.',
      'app.localhost',
      'localhost:5173',
      '127.0.0.1',
      '127.1.2.3',
      '127.000.000.001',
      '[::1]',
      '::1',
      '0:0:0:0:0:0:0:1',
      '[0:0:0:0:0:0:0:1]',
      '0.0.0.0',
      '::',
      '[::]',
      '::ffff:127.0.0.1',
      '[::ffff:7f00:1]',
    ])('treats %o as this machine', (input) => {
      expect(isLoopbackHost(input)).toBe(true)
    })

    it.for([
      'gpu-box.lan',
      '10.0.0.5',
      '100.74.161.87',
      '128.0.0.1',
      '227.0.0.1',
      'notlocalhost',
      'localhost.evil.com',
      '2001:db8::1',
      '::ffff:10.0.0.1',
      '[::ffff:a00:5]',
      'cloud.comfy.org',
    ])('does NOT treat %o as this machine', (input) => {
      expect(isLoopbackHost(input)).toBe(false)
    })
  })
})
