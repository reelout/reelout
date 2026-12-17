// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { readCargoConfigurations } from '@reelout/cargo'
import { createConsola } from 'consola/core'
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const writeConfiguration = async (directory: string, content: string) => {
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, 'config.toml'), `${content}\n`)
}

test('reads the home configuration before project configurations', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(home, '.cargo'), 'key = "home"')
    await writeConfiguration(path.join(project, '.cargo'), 'key = "project"')

    const files = (await readCargoConfigurations(context))
      .filter(({ data }) => data !== undefined)
      .map(({ file }) => file)

    expect(files[0]).toBe(path.join(home, '.cargo', 'config.toml'))
    expect(files.at(-1)).toBe(path.join(project, '.cargo', 'config.toml'))
  })
})

test('ranks the home configuration at its ancestor-chain position', async () => {
  await temporaryDirectoryTask(async (base) => {
    const home = path.join(base, 'home')
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(base, '.cargo'), 'key = "base"')
    await writeConfiguration(path.join(home, '.cargo'), 'key = "home"')
    await writeConfiguration(path.join(project, '.cargo'), 'key = "project"')

    const files = (await readCargoConfigurations(context))
      .filter(({ data }) => data !== undefined)
      .map(({ file }) => file)

    const baseIndex = files.indexOf(path.join(base, '.cargo', 'config.toml'))

    const homeIndex = files.indexOf(path.join(home, '.cargo', 'config.toml'))

    const projectIndex = files.indexOf(
      path.join(project, '.cargo', 'config.toml')
    )

    expect(baseIndex).toBeGreaterThan(-1)
    expect(homeIndex).toBeGreaterThan(baseIndex)
    expect(projectIndex).toBeGreaterThan(homeIndex)

    expect(
      files.filter((file) => file === path.join(home, '.cargo', 'config.toml'))
    ).toHaveLength(1)
  })
})

test('ranks an off-chain cargo home before the ancestor chain', async () => {
  await temporaryDirectoryTask(async (base) => {
    const home = path.join(base, 'home')
    const project = path.join(base, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(home, '.cargo'), 'key = "home"')
    await writeConfiguration(path.join(project, '.cargo'), 'key = "project"')

    const files = (await readCargoConfigurations(context))
      .filter(({ data }) => data !== undefined)
      .map(({ file }) => file)

    expect(files[0]).toBe(path.join(home, '.cargo', 'config.toml'))
    expect(files.at(-1)).toBe(path.join(project, '.cargo', 'config.toml'))
  })
})

test('prefers the extension-less configuration file over config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    const cargoDirectory = path.join(home, '.cargo')

    context.env = { HOME: home }
    context.cwd = home

    await mkdir(cargoDirectory, { recursive: true })
    await writeFile(path.join(cargoDirectory, 'config'), 'key = "legacy"\n')
    await writeFile(path.join(cargoDirectory, 'config.toml'), 'key = "toml"\n')

    const configurations = await readCargoConfigurations(context)

    expect(configurations.at(-1)?.file).toBe(
      path.join(cargoDirectory, 'config')
    )
    expect(configurations.at(-1)?.data).toEqual({ key: 'legacy' })
  })
})

test('prefers CARGO_HOME over HOME for the home configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    const cargoHome = path.join(home, 'cargo-home')

    context.env = { CARGO_HOME: cargoHome, HOME: home }
    context.cwd = home

    await writeConfiguration(cargoHome, 'key = "cargo-home"')
    await writeConfiguration(path.join(home, '.cargo'), 'key = "home"')

    const configurations = await readCargoConfigurations(context)

    expect(configurations[0]?.file).toBe(path.join(cargoHome, 'config.toml'))
    expect(configurations[0]?.data).toEqual({ key: 'cargo-home' })
  })
})

test('resolves undefined data for missing configuration files', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    const configurations = await readCargoConfigurations(context)

    expect(configurations.length).toBeGreaterThan(0)
    expect(configurations.every(({ data }) => data === undefined)).toBe(true)
  })
})

test('discovers the default cargo home once when it sits on the ancestor chain', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(home, '.cargo'), 'key = "home"')

    const files = (await readCargoConfigurations(context)).map(
      ({ file }) => file
    )

    expect(
      files.filter((file) => file === path.join(home, '.cargo', 'config.toml'))
    ).toHaveLength(1)
  })
})

test('discovers a CARGO_HOME inside the ancestor chain once', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { CARGO_HOME: path.join(project, '.cargo'), HOME: home }
    context.cwd = project

    await writeConfiguration(path.join(project, '.cargo'), 'key = "project"')

    const files = (await readCargoConfigurations(context)).map(
      ({ file }) => file
    )

    expect(
      files.filter(
        (file) => file === path.join(project, '.cargo', 'config.toml')
      )
    ).toHaveLength(1)
  })
})

test('logs a debug message when a configuration file is not valid TOML', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }
    context.cwd = home

    context.logger = createConsola({ mockFn: () => debugLogger })

    await writeConfiguration(path.join(home, '.cargo'), 'not = [valid')

    const configurations = await readCargoConfigurations(context)

    expect(configurations.at(-1)?.data).toBe(undefined)

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('could not be parsed')
    )
  })
})

test('logs a debug message when a configuration file cannot be read', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }
    context.cwd = home

    context.logger = createConsola({ mockFn: () => debugLogger })

    await mkdir(path.join(home, '.cargo', 'config.toml'), { recursive: true })

    const configurations = await readCargoConfigurations(context)

    expect(configurations.at(-1)?.data).toBe(undefined)

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('could not be read')
    )
  })
})

test('follows the include entries of a discovered configuration file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }
    context.cwd = home

    const cargoDirectory = path.join(home, '.cargo')

    await writeConfiguration(
      cargoDirectory,
      'include = ["other.toml"]\n\n[registry]\ntoken = "own-token"'
    )
    await writeFile(
      path.join(cargoDirectory, 'other.toml'),
      '[registries.alternate]\ntoken = "included"\n'
    )

    const configurations = await readCargoConfigurations(context)

    expect(configurations.at(-1)?.data).toEqual({
      registry: { token: 'own-token' },
      registries: { alternate: { token: 'included' } },
    })
  })
})

test.skipIf(process.platform === 'win32')(
  'reads a symlinked cargo home once at its ancestor-chain position',
  async () => {
    await temporaryDirectoryTask(async (base) => {
      const home = path.join(base, 'home')
      const project = path.join(base, 'project')

      await mkdir(project, { recursive: true })
      await writeConfiguration(path.join(home, '.cargo'), 'key = "home"')
      await symlink(
        path.join(home, '.cargo'),
        path.join(project, '.cargo'),
        'dir'
      )

      context.env = { CARGO_HOME: path.join(home, '.cargo'), HOME: base }
      context.cwd = project

      const files = (await readCargoConfigurations(context))
        .filter(({ data }) => data !== undefined)
        .map(({ file }) => file)

      const canonical = await realpath(path.join(home, '.cargo', 'config.toml'))

      expect(files.filter((file) => file === canonical)).toHaveLength(1)
    })
  }
)
