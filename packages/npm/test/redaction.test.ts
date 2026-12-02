// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { Package, ReleasePlan } from '@reelout/core'
import type { PackageManagerInfo } from '@reelout/npm'
import { probePublishedVersion } from '@reelout/npm'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const packageManager = { name: 'npm' } as PackageManagerInfo

const pkg = { name: 'a', location: 'a' } as Package

const plan = {
  package: pkg,
  history: [],
  release: { type: 'patch', version: '1.2.3' },
} as ReleasePlan

test('redacts the injected registry token from the failing version probe', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-registry-token-value' }

    await mkdir(path.join(cwd, 'a'))
    await mkdir(path.join(cwd, 'bin'))

    await writeFile(
      path.join(cwd, 'bin', 'npm'),
      '#!/bin/sh\nenv >&2\nexit 1\n'
    )

    await chmod(path.join(cwd, 'bin', 'npm'), 0o755)

    vi.stubEnv(
      'PATH',
      `${path.join(cwd, 'bin')}${path.delimiter}${process.env.PATH}`
    )

    const error = (await probePublishedVersion(
      context,
      plan,
      packageManager
    ).catch((err: unknown) => err)) as Error

    expect(error).toBeInstanceOf(Error)

    expect(error.message).toContain('[REDACTED]')
    expect(error.message).not.toContain('mock-registry-token-value')
  })
})
