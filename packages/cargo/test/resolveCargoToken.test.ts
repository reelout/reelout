// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveCargoToken } from '@reelout/cargo'
import { createConsola } from 'consola/core'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const osHome = vi.hoisted(() => ({ dir: '' }))

const resolveCargoVersion = vi.hoisted(() => vi.fn())

vi.mock('node:os', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  homedir: () => osHome.dir,
}))

vi.mock(import('@reelout/cargo/resolveCargoVersion'), () => ({
  resolveCargoVersion,
}))

const writeCargoFile = async (home: string, name: string, content: string) => {
  await mkdir(path.join(home, '.cargo'), { recursive: true })
  await writeFile(path.join(home, '.cargo', name), `${content}\n`)
}

const writeCredentials = async (home: string, credentials: string) => {
  await writeCargoFile(home, 'credentials.toml', credentials)
}

const resolved = (token: string, source: string) => ({
  status: 'resolved',
  token,
  source,
})

const missing = { status: 'missing' }

const blankAt = (source: string) => ({ status: 'blank', source })

const credentialsSource = (home: string, name = 'credentials.toml') =>
  `[registry] token of the credentials file "${path.join(home, '.cargo', name)}" (or of a file it includes)`

const topLevelCredentialsSource = (home: string, name = 'credentials.toml') =>
  `top-level token of the credentials file "${path.join(home, '.cargo', name)}" (or of a file it includes)`

const configSource = (directory: string, name = 'config.toml') =>
  `[registry] token of the cargo configuration file "${path.join(directory, '.cargo', name)}" (or of a file it includes)`

beforeEach(() => {
  vi.resetAllMocks()
  resolveCargoVersion.mockResolvedValue(undefined)
})

test('prefers the CARGO_REGISTRY_TOKEN environment variable', async () => {
  context.env = { CARGO_REGISTRY_TOKEN: '  mock-registry-token  ' }

  await expect(resolveCargoToken(context)).resolves.toEqual(
    resolved('mock-registry-token', 'CARGO_REGISTRY_TOKEN environment variable')
  )
})

test('reports a defined empty CARGO_REGISTRY_TOKEN as blank', async () => {
  context.env = { CARGO_REGISTRY_TOKEN: '' }

  await expect(resolveCargoToken(context)).resolves.toEqual(
    blankAt('CARGO_REGISTRY_TOKEN environment variable')
  )
})

test('reports a blank CARGO_REGISTRY_TOKEN that shadows the credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_REGISTRY_TOKEN: '   ', HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      blankAt('CARGO_REGISTRY_TOKEN environment variable')
    )
  })
})

test('falls back to the cargo credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('credentials-token', credentialsSource(home))
    )
  })
})

test('prefers CARGO_HOME for the credentials file', async () => {
  await temporaryDirectoryTask(async (cargoHome) => {
    context.env = { CARGO_HOME: cargoHome, HOME: '/nonexistent' }

    await mkdir(cargoHome, { recursive: true })
    await writeFile(
      path.join(cargoHome, 'credentials.toml'),
      '[registry]\ntoken = "credentials-token"\n'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved(
        'credentials-token',
        `[registry] token of the credentials file "${path.join(cargoHome, 'credentials.toml')}" (or of a file it includes)`
      )
    )
  })
})

test('falls back to the system home directory', async () => {
  await temporaryDirectoryTask(async (mockHome) => {
    osHome.dir = mockHome

    context.env = {}

    await writeCredentials(mockHome, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('credentials-token', credentialsSource(mockHome))
    )
  })
})

test('reports missing when the credentials file has no registry table', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[other]\nkey = "value"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('reports missing without credentials', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('reports missing when the credentials file is invalid TOML', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'not = [valid')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('reports a whitespace-only credentials token as blank', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "   "')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      blankAt(credentialsSource(home))
    )
  })
})

test('reports a blank credentials token that shadows the configuration files', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = ""')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "config"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      blankAt(credentialsSource(home))
    )
  })
})

test('reports missing for non-string tokens', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = 123')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('reads the legacy credentials file without an extension', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', '[registry]\ntoken = "legacy"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('legacy', credentialsSource(home, 'credentials'))
    )
  })
})

test('prefers the legacy credentials file over credentials.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', '[registry]\ntoken = "legacy"')
    await writeCredentials(home, '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('legacy', credentialsSource(home, 'credentials'))
    )
  })
})

test('skips an unparseable legacy credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }

    context.logger = createConsola({ mockFn: () => debugLogger })

    await writeCargoFile(home, 'credentials', 'not = [valid')
    await writeCredentials(home, '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('could not be parsed')
    )
  })
})

test('reports a blank top-level credentials token that shadows the configuration files', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', 'token = ""')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "config"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      blankAt(topLevelCredentialsSource(home, 'credentials'))
    )
  })
})

test('reads the top-level token of the legacy credentials layout', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', 'token = "legacy-top-level"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved(
        'legacy-top-level',
        topLevelCredentialsSource(home, 'credentials')
      )
    )
  })
})

test('reads the top-level token of the legacy credentials layout from credentials.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'token = "legacy-top-level"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('legacy-top-level', topLevelCredentialsSource(home))
    )
  })
})

test('prefers the registry table token over the top-level token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      'token = "legacy-top-level"\n\n[registry]\ntoken = "registry-table"'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('registry-table', credentialsSource(home))
    )
  })
})

test('suppresses the top-level token when the credentials carry an empty registry table', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'token = "legacy-top-level"\n\n[registry]')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('suppresses the top-level token when the registry table carries no token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      'token = "legacy-top-level"\n\n[registry]\ncredential-provider = "cargo:libsecret"'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('ignores a top-level token in config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config.toml', 'token = "top-level"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('ignores credentials.toml when the legacy credentials file carries no token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', '[other]\nkey = "value"')
    await writeCredentials(home, '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('reads the token from a file the credentials file includes', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'include = ["other.toml"]')
    await writeCargoFile(home, 'other.toml', '[registry]\ntoken = "included"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('included', credentialsSource(home))
    )
  })
})

test('keeps following the credentials file includes through cargo 1.100', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.100.1')

    await writeCredentials(home, 'include = ["other.toml"]')
    await writeCargoFile(home, 'other.toml', '[registry]\ntoken = "included"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('included', credentialsSource(home))
    )
  })
})

test('stops following the credentials file includes once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeCredentials(home, 'include = ["other.toml"]')
    await writeCargoFile(home, 'other.toml', '[registry]\ntoken = "included"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})

test('reads the credentials file token itself once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeCredentials(home, '[registry]\ntoken = "own"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('own', credentialsSource(home))
    )
  })
})

test('reads the token from config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "config"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('config', configSource(home))
    )
  })
})

test('reads the token from a file the configuration file includes', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config.toml', 'include = ["other.toml"]')
    await writeCargoFile(home, 'other.toml', '[registry]\ntoken = "included"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('included', configSource(home))
    )
  })
})

test('reads the token from the legacy config file without an extension', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config', '[registry]\ntoken = "legacy"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('legacy', configSource(home, 'config'))
    )
  })
})

test('prefers the legacy config file over config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config', '[registry]\ntoken = "legacy"')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('legacy', configSource(home, 'config'))
    )
  })
})

test('skips an unparseable legacy config file', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }

    context.logger = createConsola({ mockFn: () => debugLogger })

    await writeCargoFile(home, 'config', 'not = [valid')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('could not be parsed')
    )
  })
})

test('prefers credentials.toml over config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "toml"')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "config"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('toml', credentialsSource(home))
    )
  })
})

test('reads the token from a project-level config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ntoken = "project"'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('project', configSource(project))
    )
  })
})

test('prefers a deeper project config over a shallower one', async () => {
  await temporaryDirectoryTask(async (home) => {
    const workspace = path.join(home, 'workspace')
    const project = path.join(workspace, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(
      workspace,
      'config.toml',
      '[registry]\ntoken = "workspace"'
    )
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ntoken = "project"'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('project', configSource(project))
    )
  })
})

test('prefers the project config over the home config', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "home"')
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ntoken = "project"'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('project', configSource(project))
    )
  })
})

test('keeps the home config token when the project config carries none', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "home"')
    await writeCargoFile(project, 'config.toml', '[other]\nkey = "value"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('home', configSource(home))
    )
  })
})

test('reports a blank configuration token that shadows shallower configurations', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "home"')
    await writeCargoFile(project, 'config.toml', '[registry]\ntoken = "   "')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      blankAt(configSource(project))
    )
  })
})

test('resolves a deeper configuration token over a shallower blank one', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = ""')
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ntoken = "project"'
    )

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('project', configSource(project))
    )
  })
})

test('reads the token from a project-level config file without an extension', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(project, 'config', '[registry]\ntoken = "project"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('project', configSource(project, 'config'))
    )
  })
})

test('ranks the home configuration token above a shallower ancestor configuration', async () => {
  await temporaryDirectoryTask(async (base) => {
    const home = path.join(base, 'home')
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(base, 'config.toml', '[registry]\ntoken = "base"')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "home"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('home', configSource(home))
    )
  })
})

test('treats an empty CARGO_HOME as unset', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_HOME: '', HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toEqual(
      resolved('credentials-token', credentialsSource(home))
    )
  })
})

test('reads no token from a whitespace-only CARGO_HOME', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_HOME: '   ', HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toEqual(missing)
  })
})
