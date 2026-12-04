// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package } from '@reelout/core'
import { hasConfiguredAuth } from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const loadConfig = vi.hoisted(() => vi.fn())

vi.mock('../src/loadConfig', () => ({ loadConfig }))

test('fails with a contextual error when the npm configuration cannot be loaded', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'example-pkg',
        version: '1.0.0',
        publishConfig: { registry: 'https://registry.example.com/' },
      })
    )

    context.cwd = cwd

    const failure = new Error('the npm CLI could not be resolved')

    loadConfig.mockRejectedValue(failure)

    const pkg: Pick<Package, 'location' | 'name'> = {
      location: '.',
      name: 'example-pkg',
    }

    await expect(
      hasConfiguredAuth(context, pkg, { isYarnBerry: false })
    ).rejects.toThrow(
      'The npm configuration of "example-pkg" could not be loaded while detecting ambient registry credentials: the npm CLI could not be resolved'
    )

    await expect(
      hasConfiguredAuth(context, pkg, { isYarnBerry: false })
    ).rejects.toHaveProperty('cause', failure)
  })
})
