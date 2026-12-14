// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CompleteReleasePlan, PackageManagerInfo } from '@reelout/npm'
import { otpRejectionError } from '@reelout/npm/otpRejectionError'
import { expect, test } from 'vitest'

const plan = (name: string): CompleteReleasePlan => ({
  package: {
    provider: '@reelout/npm',
    name,
    version: '1.0.0',
    private: false,
    root: false,
    entry: false,
    dependencies: [],
    location: '.',
  },
  history: [],
  release: { type: 'minor', version: '1.1.0' },
})

const packageManager = (
  overrides: Partial<PackageManagerInfo> = {}
): PackageManagerInfo => ({
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
  ...overrides,
})

test('names every npm remedy for a direct npm publish', () => {
  const error = otpRejectionError(
    plan('a'),
    '@reelout/npm',
    packageManager(),
    {},
    [],
    new Error('npm error code EOTP')
  )

  expect(error.message).toBe(
    'The registry rejected the publish of "a" with a one-time-password requirement: a non-interactive release cannot provide one. Publish with a granular access token whose Bypass-2FA setting is enabled (npm removes direct publishing with bypass-2FA tokens in January 2027), enable the "stage" option of the @reelout/npm plugin to stage versions for approval instead (npm 11.15.0 or newer), or turn off the npm account\'s two-factor authentication requirement for publishing, then retry the release.'
  )
})

test('names the pnpm staged-publishing floor', () => {
  const error = otpRejectionError(
    plan('a'),
    '@reelout/npm',
    packageManager({ name: 'pnpm', isNpm: false, isPnpm: true }),
    {},
    [],
    new Error('ERR_PNPM_OTP_NON_INTERACTIVE')
  )

  expect(error.message).toContain('(pnpm 11.3.0 or newer)')
})

test('names the Yarn staged-publishing floor', () => {
  const error = otpRejectionError(
    plan('a'),
    '@reelout/yarn',
    packageManager({
      name: 'yarn',
      isNpm: false,
      isYarn: true,
      isYarnBerry: true,
    }),
    {},
    [],
    new Error('Invalid OTP token')
  )

  expect(error.message).toContain('(yarn 4.16.0 or newer)')
  expect(error.message).toContain('the @reelout/yarn plugin')
})

test('drops the staged-publishing remedy from an already staged publish', () => {
  const error = otpRejectionError(
    plan('a'),
    '@reelout/npm',
    packageManager(),
    { stage: true },
    [],
    new Error('npm error code EOTP')
  )

  expect(error.message).not.toContain('"stage" option')
  expect(error.message).toContain('Bypass-2FA setting')
})

test('drops the staged-publishing remedy under Yarn Classic', () => {
  const error = otpRejectionError(
    plan('a'),
    '@reelout/yarn',
    packageManager({
      name: 'yarn',
      isNpm: false,
      isYarn: true,
      isYarnClassic: true,
    }),
    {},
    [],
    new Error('Incorrect one-time password.')
  )

  expect(error.message).not.toContain('"stage" option')
  expect(error.message).toContain('Bypass-2FA setting')
})

test('names the packages the rejection left unpublished', () => {
  const error = otpRejectionError(
    plan('a'),
    '@reelout/npm',
    packageManager(),
    {},
    [plan('b')],
    new Error('npm error code EOTP')
  )

  expect(error.message).toContain(
    'Packages "a", "b" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )
})

test('attaches the rejected publish error as its cause', () => {
  const cause = new Error('npm error code EOTP')

  const error = otpRejectionError(
    plan('a'),
    '@reelout/npm',
    packageManager(),
    {},
    [],
    cause
  )

  expect(error.cause).toBe(cause)
})
