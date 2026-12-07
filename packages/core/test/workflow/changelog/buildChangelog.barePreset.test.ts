// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { buildChangelog } from '@reelout/core'
import type createPreset from 'conventional-changelog-conventionalcommits'
import { vol } from 'memfs'
import { expect, test, vi } from 'vitest'
import { context } from '../../../../../test/mock/context'
import { createMockCommit } from '../../../../../test/mock/git'

vi.mock(
  import('conventional-changelog-conventionalcommits'),
  async (importActual) => ({
    default: (async () => {
      const { writer } = await (await importActual()).default()

      return { writer: { ...writer, headerPartial: undefined } }
    }) as unknown as typeof createPreset,
  })
)

test('omits the version header when the preset ships no header partial', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
    '/repo/CHANGELOG.md': '',
  })

  const result = await buildChangelog(
    context,
    [
      await createMockCommit(
        'a1b2c3d',
        'feat(auth): add OAuth2 provider support'
      ),
    ],
    { version: '1.0.0' }
  )

  expect(result).toMatchInlineSnapshot(`
    "### Features

    - **auth:** add OAuth2 provider support a1b2c3d
    "
  `)
})
