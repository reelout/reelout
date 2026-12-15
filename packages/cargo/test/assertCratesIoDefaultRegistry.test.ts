// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { assertCratesIoDefaultRegistry } from '@reelout/cargo'
import { createConsola } from 'consola/core'
import fs from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const readFile = vi.hoisted(() => vi.fn())

const resolveCargoVersion = vi.hoisted(() => vi.fn())

vi.mock('node:fs/promises', async (importActual) => {
  const actual = await importActual<Record<string, unknown>>()

  readFile.mockImplementation(actual.readFile as typeof readFile)

  return {
    ...actual,
    readFile,
    default: { ...actual, readFile },
  }
})

vi.mock(import('@reelout/cargo/resolveCargoVersion'), () => ({
  resolveCargoVersion,
}))

const writeCargoConfig = async (cargoHome: string, content: string) => {
  await fs.mkdir(cargoHome, { recursive: true })

  await fs.writeFile(path.join(cargoHome, 'config.toml'), `${content}\n`)
}

const writeCargoCredentials = async (cargoHome: string, content: string) => {
  await fs.mkdir(cargoHome, { recursive: true })

  await fs.writeFile(path.join(cargoHome, 'credentials.toml'), `${content}\n`)
}

beforeEach(async () => {
  vi.resetAllMocks()

  resolveCargoVersion.mockResolvedValue(undefined)

  const actual =
    await vi.importActual<Record<string, unknown>>('node:fs/promises')

  readFile.mockImplementation(actual.readFile as typeof readFile)
})

test('resolves without a configured default registry', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('resolves when CARGO_REGISTRY_DEFAULT names crates.io', async () => {
  context.env = { CARGO_REGISTRY_DEFAULT: 'crates-io' }

  await expect(assertCratesIoDefaultRegistry(context)).resolves.toBeUndefined()
})

test('fails when CARGO_REGISTRY_DEFAULT names another registry', async () => {
  context.env = { CARGO_REGISTRY_DEFAULT: 'my-registry' }

  await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
    'The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Unset CARGO_REGISTRY_DEFAULT, then retry the release.'
  )
})

test('ignores a whitespace-only CARGO_REGISTRY_DEFAULT', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_REGISTRY_DEFAULT: '   ', HOME: home }

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('resolves when config.toml defaults to crates.io', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "crates-io"')

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('fails when config.toml defaults to another registry', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "my-registry"')

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'config.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('fails when the extension-less legacy config file defaults to another registry', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await fs.mkdir(cargoHome, { recursive: true })

    await fs.writeFile(
      path.join(cargoHome, 'config'),
      '[registry]\ndefault = "my-registry"\n'
    )

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'config')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('prefers the legacy config file over config.toml of the same directory', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "crates-io"')

    await fs.writeFile(
      path.join(cargoHome, 'config'),
      '[registry]\ndefault = "my-registry"\n'
    )

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'config')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('ignores config.toml when the legacy config file of the same directory has no default registry', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "my-registry"')

    await fs.writeFile(
      path.join(cargoHome, 'config'),
      '[other]\nkey = "value"\n'
    )

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('fails when a project-level config.toml defaults to another registry', async () => {
  await temporaryDirectoryTask(async (project) => {
    context.env = { CARGO_HOME: path.join(project, 'cargo-home') }
    context.cwd = project

    await fs.mkdir(path.join(project, '.cargo'), { recursive: true })

    await fs.writeFile(
      path.join(project, '.cargo', 'config.toml'),
      '[registry]\ndefault = "my-registry"\n'
    )

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(project, '.cargo', 'config.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('prefers deeper configuration directories over the cargo home and shallower ancestors', async () => {
  await temporaryDirectoryTask(async (project) => {
    context.env = { CARGO_HOME: path.join(project, 'cargo-home') }
    context.cwd = path.join(project, 'nested')

    await writeCargoConfig(
      path.join(project, 'cargo-home'),
      '[registry]\ndefault = "my-registry"'
    )

    await fs.mkdir(path.join(project, '.cargo'), { recursive: true })

    await fs.writeFile(
      path.join(project, '.cargo', 'config.toml'),
      '[registry]\ndefault = "my-registry"\n'
    )

    await fs.mkdir(path.join(project, 'nested', '.cargo'), { recursive: true })

    await fs.writeFile(
      path.join(project, 'nested', '.cargo', 'config.toml'),
      '[registry]\ndefault = "crates-io"\n'
    )

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('prefers CARGO_REGISTRY_DEFAULT over config.toml', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = {
      CARGO_HOME: cargoHome,
      CARGO_REGISTRY_DEFAULT: 'crates-io',
    }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "my-registry"')

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('resolves when config.toml is missing', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('resolves when config.toml cannot be parsed', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, 'not = [valid')

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()
  })
})

test('logs a debug message when config.toml cannot be read', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }

    context.logger = createConsola({ mockFn: () => debugLogger })

    readFile.mockRejectedValueOnce(
      Object.assign(new Error('permission denied'), { code: 'EACCES' })
    )

    await expect(
      assertCratesIoDefaultRegistry(context)
    ).resolves.toBeUndefined()

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('could not be read: permission denied')
    )
  })
})

test('fails when the credentials file defaults to another registry', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoCredentials(
      cargoHome,
      '[registry]\ndefault = "my-registry"'
    )

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'credentials.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('fails when the credentials file includes a default entry', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoCredentials(cargoHome, 'include = ["extra.toml"]')
    await fs.writeFile(
      path.join(cargoHome, 'extra.toml'),
      '[registry]\ndefault = "my-registry"\n'
    )

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'credentials.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('prefers the credentials file default over the configuration one', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "crates-io"')
    await writeCargoCredentials(
      cargoHome,
      '[registry]\ndefault = "my-registry"'
    )

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'credentials.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('keeps the configuration default when the credentials file carries none', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    await writeCargoConfig(cargoHome, '[registry]\ndefault = "my-registry"')
    await writeCargoCredentials(cargoHome, '[registry]\ntoken = "crates-token"')

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'config.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})

test('ignores the credentials file default once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    // The configuration default stays enforced — the credentials
    // default is the one that must be ignored.
    await writeCargoConfig(cargoHome, '[registry]\ndefault = "my-registry"')
    await writeCargoCredentials(cargoHome, '[registry]\ndefault = "crates-io"')

    await expect(assertCratesIoDefaultRegistry(context)).rejects.toThrow(
      `The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "${path.join(cargoHome, 'config.toml')}" or the configuration file it includes, then retry the release.`
    )
  })
})
