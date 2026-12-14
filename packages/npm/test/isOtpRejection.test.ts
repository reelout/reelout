// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { isOtpRejection } from '@reelout/npm'
import { expect, test } from 'vitest'

test('matches the npm EOTP publish rejection', () => {
  expect(
    isOtpRejection(
      new Error(`Command 'npm publish' failed (exit code 1)
npm error code EOTP
npm error This operation requires a one-time password from your authenticator.
npm error You can provide a one-time password by passing --otp=<code> to the command you ran.`)
    )
  ).toBe(true)
})

test('matches the npm one-time-password requirement message', () => {
  expect(
    isOtpRejection(new Error('This operation requires a one-time password.'))
  ).toBe(true)
})

test('matches the npm OTP registry rejection message', () => {
  expect(
    isOtpRejection(
      new Error('HttpErrorAuthOTP: OTP required for authentication')
    )
  ).toBe(true)
})

test('matches the pnpm non-interactive one-time-password rejection', () => {
  expect(
    isOtpRejection(
      new Error(
        'ERR_PNPM_OTP_NON_INTERACTIVE The registry requires additional authentication, but pnpm is not running in an interactive terminal'
      )
    )
  ).toBe(true)
})

test('matches the pnpm second one-time-password challenge rejection', () => {
  expect(
    isOtpRejection(
      new Error(
        'ERR_PNPM_OTP_SECOND_CHALLENGE The registry requested a one-time password (OTP) a second time after one was already provided'
      )
    )
  ).toBe(true)
})

test('matches the Yarn Berry invalid one-time-password rejection', () => {
  expect(isOtpRejection(new Error('YN0041: Invalid OTP token'))).toBe(true)
})

test('matches the Yarn Berry non-interactive terminal rejection', () => {
  expect(
    isOtpRejection(
      new Error(
        'YN0033: The registry requires additional authentication, but Yarn is not running in an interactive terminal'
      )
    )
  ).toBe(true)
})

test('matches the Yarn Classic wrong one-time-password rejection', () => {
  expect(isOtpRejection(new Error('Incorrect one-time password.'))).toBe(true)
})

test('matches a one-time-password rejection carried as a plain string', () => {
  expect(isOtpRejection('npm error code EOTP')).toBe(true)
})

test('ignores credential rejections', () => {
  expect(isOtpRejection(new Error('npm error code E401'))).toBe(false)
})

test('ignores already-published rejections', () => {
  expect(
    isOtpRejection(
      new Error(
        'npm error code EPUBLISHCONFLICT 409 Conflict - You cannot publish over the previously published versions: 1.2.3.'
      )
    )
  ).toBe(false)
})

test('ignores staged-publishing requirement rejections', () => {
  expect(isOtpRejection(new Error('npm error code E_STAGE_REQUIRED'))).toBe(
    false
  )
})

test('ignores unreachable registry errors', () => {
  expect(
    isOtpRejection(new Error('getaddrinfo ENOTFOUND registry.npmjs.org'))
  ).toBe(false)
})
