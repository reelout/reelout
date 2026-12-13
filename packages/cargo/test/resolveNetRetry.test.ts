// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveNetRetry } from '@reelout/cargo'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import { context } from '../../../test/mock/context'

const writeConfiguration = async (directory: string, content: string) => {
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, 'config.toml'), `${content}\n`)
}

test('resolves CARGO_NET_RETRY from the environment', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: '7', HOME: home }
    context.cwd = home

    await expect(resolveNetRetry(context)).resolves.toBe(7)
  })
})

test('resolves CARGO_NET_RETRY with a leading plus sign', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: '+7', HOME: home }
    context.cwd = home

    await expect(resolveNetRetry(context)).resolves.toBe(7)
  })
})

test('resolves zero retries from the environment', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: '0', HOME: home }
    context.cwd = home

    await expect(resolveNetRetry(context)).resolves.toBe(0)
  })
})

test('ignores invalid CARGO_NET_RETRY values', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.cwd = home

    for (const value of ['abc', '-1', '3.5', ' 3']) {
      context.env = { CARGO_NET_RETRY: value, HOME: home }

      await expect(resolveNetRetry(context)).resolves.toBe(3)
    }
  })
})

test('falls back to the configured net.retry when CARGO_NET_RETRY is invalid', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: 'abc', HOME: home }
    context.cwd = home

    await writeConfiguration(path.join(home, '.cargo'), '[net]\nretry = 5')

    await expect(resolveNetRetry(context)).resolves.toBe(5)
  })
})

test('accepts CARGO_NET_RETRY at the largest value cargo parses', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: '4294967295', HOME: home }
    context.cwd = home

    await expect(resolveNetRetry(context)).resolves.toBe(4294967295)
  })
})

test('ignores CARGO_NET_RETRY beyond the range cargo parses', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: '4294967296', HOME: home }
    context.cwd = home

    await expect(resolveNetRetry(context)).resolves.toBe(3)
  })
})

test('reads net.retry from the deepest configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(home, '.cargo'), '[net]\nretry = 5')
    await writeConfiguration(path.join(project, '.cargo'), '[net]\nretry = 9')

    await expect(resolveNetRetry(context)).resolves.toBe(9)
  })
})

test('falls back to shallower configurations without net.retry', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(home, '.cargo'), '[net]\nretry = 5')
    await writeConfiguration(path.join(project, '.cargo'), 'key = "project"')

    await expect(resolveNetRetry(context)).resolves.toBe(5)
  })
})

test('resolves zero retries from the configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    await writeConfiguration(path.join(home, '.cargo'), '[net]\nretry = 0')

    await expect(resolveNetRetry(context)).resolves.toBe(0)
  })
})

test('ignores invalid net.retry values', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    for (const retry of ['-1', '"three"', '3.5']) {
      await writeConfiguration(
        path.join(home, '.cargo'),
        `[net]\nretry = ${retry}`
      )

      await expect(resolveNetRetry(context)).resolves.toBe(3)
    }
  })
})

test('accepts an integral-valued float net.retry where cargo rejects it', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    await writeConfiguration(path.join(home, '.cargo'), '[net]\nretry = 6.0')

    await expect(resolveNetRetry(context)).resolves.toBe(6)
  })
})

test('accepts net.retry at the largest value cargo parses', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    await writeConfiguration(
      path.join(home, '.cargo'),
      '[net]\nretry = 4294967295'
    )

    await expect(resolveNetRetry(context)).resolves.toBe(4294967295)
  })
})

test('ignores net.retry beyond the range cargo parses', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    await writeConfiguration(
      path.join(home, '.cargo'),
      '[net]\nretry = 4294967296'
    )

    await expect(resolveNetRetry(context)).resolves.toBe(3)
  })
})

test('prefers the environment over the configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_NET_RETRY: '2', HOME: home }
    context.cwd = home

    await writeConfiguration(path.join(home, '.cargo'), '[net]\nretry = 9')

    await expect(resolveNetRetry(context)).resolves.toBe(2)
  })
})

test('falls back to the default without configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    await expect(resolveNetRetry(context)).resolves.toBe(3)
  })
})
