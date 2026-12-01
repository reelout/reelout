// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/fs'

import type { Workspace } from '@reelout/core'
import { loadRootPackage } from '@reelout/npm'
import { createConsola } from 'consola/core'
import { vol } from 'memfs'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMockLogger, logger } from '../../../test/mock/context'

let workspace: Workspace

beforeEach(() => {
  workspace = { entry: '.', members: null }
})

test('returns root package when exists', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '2.0.0' }),
  })

  expect(await loadRootPackage('/repo', workspace)).toMatchInlineSnapshot(`
    {
      "status": "fulfilled",
      "value": {
        "dependencies": [],
        "entry": true,
        "files": "**/*",
        "location": ".",
        "name": "",
        "private": undefined,
        "root": true,
        "version": "2.0.0",
      },
    }
  `)
})

test('returns rejected result when cannot read', async () => {
  expect(await loadRootPackage('/repo', workspace)).toMatchInlineSnapshot(`
    {
      "reason": [Error: JSON file at "[1m/repo/package.json[22m" could not be read.],
      "status": "rejected",
    }
  `)
})

test('logs a failed root load at warn level when the entry is elsewhere', async () => {
  workspace.entry = 'packages/foo'

  await loadRootPackage('/repo', workspace, { logger: createMockLogger() })

  expect(logger).toHaveBeenCalledTimes(1)
  expect(logger).toHaveBeenCalledWith(
    expect.stringContaining('Package could not be loaded:')
  )
})

test('logs a failed root load at debug level when it is the entry', async () => {
  const debugLogger = vi.fn()

  await loadRootPackage('/repo', workspace, {
    logger: createConsola({
      mockFn: (type) => (type === 'debug' ? debugLogger : () => {}),
    }),
  })

  expect(debugLogger).toHaveBeenCalledTimes(1)
  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('Package could not be loaded:')
  )
})
