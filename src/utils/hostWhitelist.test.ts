import { describe, expect, it } from 'vitest'

import {
  isHostWhitelisted,
  isLoopbackHost,
  normalizeHost
} from '@/utils/hostWhitelist'

describe('hostWhitelist utils', () => {
  describe('normalizeHost', () => {
    it.for([
      ['LOCALHOST', 'localhost'],
      ['localhost.', 'localhost'],
      ['localhost:5173', 'localhost'],
      ['127.0.0.1:5173', '127.0.0.1'],
      ['[::1]:5173', '::1'],
      ['[::1]', '::1'],
      ['::1', '::1'],
      ['  [::1]  ', '::1'],
      ['APP.LOCALHOST', 'app.localhost'],
      ['example.com.', 'example.com'],
      ['[2001:db8::1]:8443', '2001:db8::1'],
      ['2001:db8::1', '2001:db8::1']
    ])('normalizeHost(%o) -> %o', ([input, expected]) => {
      expect(normalizeHost(input)).toBe(expected)
    })

    it('does not strip non-numeric suffixes (not a port pattern)', () => {
      expect(normalizeHost('example.com:abc')).toBe('example.com:abc')
      expect(normalizeHost('127.0.0.1:abc')).toBe('127.0.0.1:abc')
    })
  })

  describe('isHostWhitelisted', () => {
    describe('localhost label', () => {
      it.for([
        'localhost',
        'LOCALHOST',
        'localhost.',
        'localhost:5173',
        'foo.localhost',
        'Foo.Localhost',
        'sub.foo.localhost',
        'foo.localhost:5173'
      ])('should allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(true)
      })

      it.for([
        'localhost.com',
        'evil-localhost',
        'notlocalhost',
        'foo.localhost.evil'
      ])('should NOT allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(false)
      })
    })

    describe('IPv4 127/8 loopback', () => {
      it.for([
        '127.0.0.1',
        '127.1.2.3',
        '127.255.255.255',
        '127.0.0.1:3000',
        '127.000.000.001',
        '127.0.0.1.'
      ])('should allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(true)
      })

      it.for([
        '126.0.0.1',
        '127.256.0.1',
        '127.-1.0.1',
        '127.0.0.1:abc',
        '128.0.0.1',
        '192.168.1.10',
        '10.0.0.2',
        '0.0.0.0',
        '255.255.255.255',
        '127.0.0',
        '127.0.0.1.5'
      ])('should NOT allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(false)
      })
    })

    describe('IPv6 loopback ::1 (all textual forms)', () => {
      it.for([
        '::1',
        '[::1]',
        '[::1]:5173',
        '::0001',
        '0:0:0:0:0:0:0:1',
        '0000:0000:0000:0000:0000:0000:0000:0001',
        '0:0::1',
        '0:0:0:0:0:0::1',
        '::0:1'
      ])('should allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(true)
      })

      it.for([
        '::2',
        '::',
        '::0',
        '0:0:0:0:0:0:0:2',
        'fe80::1',
        '2001:db8::1',
        '::1:5173',
        ':::1',
        '0:0:0:0:0:0:::1',
        '[::1%25lo0]',
        '[::1%25lo0]:5173',
        '::1%25lo0'
      ])('should NOT allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(false)
      })

      it('should reject empty/whitespace-only input', () => {
        expect(isHostWhitelisted('')).toBe(false)
        expect(isHostWhitelisted('   ')).toBe(false)
      })
    })

    describe('comfy.org hosts', () => {
      it.for([
        'staging.comfy.org',
        'stagingcloud.comfy.org',
        'pr-123.testingcloud.comfy.org',
        'api.v2.staging.comfy.org'
      ])('should allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(true)
      })

      it.for([
        'comfy.org.evil.com',
        'evil-comfy.org',
        'comfy.organization',
        'notcomfy.org',
        'comfy.org.hacker.net',
        'mycomfy.org.example.com'
      ])('should NOT allow %o', (input) => {
        expect(isHostWhitelisted(input)).toBe(false)
      })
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
      '[::ffff:7f00:1]'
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
      'cloud.comfy.org'
    ])('does NOT treat %o as this machine', (input) => {
      expect(isLoopbackHost(input)).toBe(false)
    })
  })
})
