// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  isCredentialRejection,
  isAuthenticatedRequestRejected,
} from '@reelout/npm'
import { expect, test } from 'vitest'

test('matches the E401 registry error code', () => {
  expect(isCredentialRejection(new Error('npm error code E401'))).toBe(true)
})

test('matches the ENEEDAUTH registry error code', () => {
  expect(isCredentialRejection(new Error('ENEEDAUTH auth required'))).toBe(true)
})

test('matches the 401 Unauthorized rejection phrase', () => {
  expect(
    isCredentialRejection(new Error('401 Unauthorized: invalid auth token'))
  ).toBe(true)
})

test('matches the Response Code: 401 rejection phrase', () => {
  expect(isCredentialRejection(new Error('Response Code: 401'))).toBe(true)
})

test('matches the Unable to authenticate rejection phrase', () => {
  expect(
    isCredentialRejection(
      new Error(
        'Unable to authenticate, your authentication token seems invalid.'
      )
    )
  ).toBe(true)
})

test('matches the not logged in rejection phrase', () => {
  expect(isCredentialRejection(new Error('You are not logged in.'))).toBe(true)
})

test('matches the pnpm whoami unauthorized error code', () => {
  expect(
    isCredentialRejection(
      new Error(
        'ERR_PNPM_WHOAMI_UNAUTHORIZED You must be logged in to use whoami'
      )
    )
  ).toBe(true)
})

test('matches the pnpm whoami failure for a rejected token', () => {
  expect(
    isCredentialRejection(
      new Error(
        'ERR_PNPM_WHOAMI_FAILED Failed to find the current user: 401 Unauthorized'
      )
    )
  ).toBe(true)
})

test('matches the Yarn Berry invalid authentication rejection', () => {
  expect(
    isCredentialRejection(new Error("Invalid authentication (as 'mock-user')"))
  ).toBe(true)
})

test('matches the Yarn Berry missing authentication rejection', () => {
  expect(
    isCredentialRejection(new Error('No authentication configured for request'))
  ).toBe(true)
})

test('ignores the Yarn Berry one-time-password rejection', () => {
  const otp = new Error('Invalid OTP token')

  expect(isCredentialRejection(otp)).toBe(false)
  expect(isAuthenticatedRequestRejected(otp)).toBe(false)
})

test('ignores the pnpm whoami failure from a registry outage', () => {
  expect(
    isCredentialRejection(
      new Error(
        'ERR_PNPM_WHOAMI_FAILED Failed to find the current user: 502 Bad Gateway'
      )
    )
  ).toBe(false)
})

test('ignores the pnpm whoami failure for a missing registry route', () => {
  expect(
    isCredentialRejection(
      new Error(
        'ERR_PNPM_WHOAMI_FAILED Failed to find the current user: 404 Not Found'
      )
    )
  ).toBe(false)
})

test('matches a rejection carried as a plain string', () => {
  expect(isCredentialRejection('401 Unauthorized')).toBe(true)
})

test('ignores unreachable registry errors', () => {
  expect(
    isCredentialRejection(new Error('getaddrinfo ENOTFOUND registry.npmjs.org'))
  ).toBe(false)
})

test('ignores not-found registry errors', () => {
  expect(isCredentialRejection(new Error('Response Code: 404'))).toBe(false)
})

test('ignores request timeout errors', () => {
  expect(isCredentialRejection(new Error('request timed out: ETIMEDOUT'))).toBe(
    false
  )
})

test('matches the GitHub Packages under-scoped token whoami rejection', () => {
  const forbidden = new Error('npm error code E403\nnpm error 403 Forbidden')

  expect(isCredentialRejection(forbidden)).toBe(false)
  expect(isAuthenticatedRequestRejected(forbidden)).toBe(true)
})

test('matches the pnpm whoami failure for a forbidden token', () => {
  expect(
    isAuthenticatedRequestRejected(
      new Error(
        'ERR_PNPM_WHOAMI_FAILED Failed to find the current user: 403 Forbidden'
      )
    )
  ).toBe(true)
})

test('matches the Yarn Berry expired credential whoami rejection', () => {
  expect(
    isAuthenticatedRequestRejected(
      new Error('Authentication failed - your credentials may have expired')
    )
  ).toBe(true)
})

test('matches every shared rejection through the authenticated-request rejection check', () => {
  expect(isAuthenticatedRequestRejected(new Error('npm error code E401'))).toBe(
    true
  )
})

test('ignores unreachable registry errors through the authenticated-request rejection check', () => {
  expect(
    isAuthenticatedRequestRejected(
      new Error('getaddrinfo ENOTFOUND registry.npmjs.org')
    )
  ).toBe(false)
})

test('ignores registry outages through the authenticated-request rejection check', () => {
  expect(
    isAuthenticatedRequestRejected(
      new Error(
        'ERR_PNPM_WHOAMI_FAILED Failed to find the current user: 502 Bad Gateway'
      )
    )
  ).toBe(false)
})

test('matches the Yarn Berry forbidden whoami rejection', () => {
  const forbidden = new Error('Response Code: 403 (Forbidden)')

  expect(isCredentialRejection(forbidden)).toBe(false)
  expect(isAuthenticatedRequestRejected(forbidden)).toBe(true)
})
