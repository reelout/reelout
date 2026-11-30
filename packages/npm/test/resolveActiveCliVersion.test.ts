// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveActiveCliVersion, type PackageManagerInfo } from '@reelout/npm'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const getPackageManagerFullVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/getPackageManagerFullVersion'), () => ({
  getPackageManagerFullVersion,
}))

const npm: PackageManagerInfo = {
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
}

const pnpm: PackageManagerInfo = {
  name: 'pnpm',
  isNpm: false,
  isPnpm: true,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
}

beforeEach(() => {
  getPackageManagerFullVersion.mockResolvedValue('11.5.1')
})

test('prefers the inspected CLI version without querying the CLI', async () => {
  const context = createMockContext()

  await expect(
    resolveActiveCliVersion(context, { ...npm, version: '11.5.1' })
  ).resolves.toBe('11.5.1')

  expect(getPackageManagerFullVersion).not.toHaveBeenCalled()
})

test('queries the CLI version once per release context', async () => {
  const context = createMockContext()

  await expect(resolveActiveCliVersion(context, npm)).resolves.toBe('11.5.1')

  await expect(resolveActiveCliVersion(context, npm)).resolves.toBe('11.5.1')

  expect(getPackageManagerFullVersion).toHaveBeenCalledTimes(1)
})

test('serves the pnpm version through the cached pnpm version lookup', async () => {
  const context = createMockContext()

  await expect(resolveActiveCliVersion(context, pnpm)).resolves.toBe('11.5.1')

  await expect(resolveActiveCliVersion(context, pnpm)).resolves.toBe('11.5.1')

  expect(getPackageManagerFullVersion).toHaveBeenCalledTimes(1)
})

test('queries the CLI version again for another release context', async () => {
  const firstContext = createMockContext()

  const secondContext = createMockContext()

  await expect(resolveActiveCliVersion(firstContext, npm)).resolves.toBe(
    '11.5.1'
  )

  await expect(resolveActiveCliVersion(secondContext, npm)).resolves.toBe(
    '11.5.1'
  )

  expect(getPackageManagerFullVersion).toHaveBeenCalledTimes(2)
})
