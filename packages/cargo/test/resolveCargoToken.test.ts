// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveCargoToken } from '@reelout/cargo'
import { collectSecretValues, resetRegisteredSecretValues } from '@reelout/core'
import { createConsola } from 'consola/core'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const osHome = vi.hoisted(() => ({ dir: '' }))

vi.mock('node:os', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  homedir: () => osHome.dir,
}))

const writeCargoFile = async (home: string, name: string, content: string) => {
  await mkdir(path.join(home, '.cargo'), { recursive: true })
  await writeFile(path.join(home, '.cargo', name), `${content}\n`)
}

const writeCredentials = async (home: string, credentials: string) => {
  await writeCargoFile(home, 'credentials.toml', credentials)
}

beforeEach(() => {
  vi.resetAllMocks()
})

test('prefers the CARGO_REGISTRY_TOKEN environment variable', async () => {
  context.env = { CARGO_REGISTRY_TOKEN: '  mock-registry-token  ' }

  await expect(resolveCargoToken(context)).resolves.toBe('mock-registry-token')
})

test('falls back to the cargo credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toBe('credentials-token')
  })
})

test('registers the credentials file token for redaction', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ntoken = "credentials-registry-token-value"'
    )

    resetRegisteredSecretValues()

    await expect(resolveCargoToken(context)).resolves.toBe(
      'credentials-registry-token-value'
    )

    expect(collectSecretValues({})).toContain(
      'credentials-registry-token-value'
    )
  })
})

test('registers the config.toml token for redaction', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(
      home,
      'config.toml',
      '[registry]\ntoken = "config-registry-token-value"'
    )

    resetRegisteredSecretValues()

    await expect(resolveCargoToken(context)).resolves.toBe(
      'config-registry-token-value'
    )

    expect(collectSecretValues({})).toContain('config-registry-token-value')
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

    await expect(resolveCargoToken(context)).resolves.toBe('credentials-token')
  })
})

test('falls back to the system home directory', async () => {
  await temporaryDirectoryTask(async (mockHome) => {
    osHome.dir = mockHome

    context.env = {}

    await writeCredentials(mockHome, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toBe('credentials-token')
  })
})

test('returns undefined when the credentials file has no registry table', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[other]\nkey = "value"')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('returns undefined without credentials', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('returns undefined when the credentials file is invalid TOML', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'not = [valid')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('returns undefined for whitespace-only tokens', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_REGISTRY_TOKEN: '   ', HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "   "')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('returns undefined for non-string tokens', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ntoken = 123')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('reads the legacy credentials file without an extension', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', '[registry]\ntoken = "legacy"')

    await expect(resolveCargoToken(context)).resolves.toBe('legacy')
  })
})

test('prefers the legacy credentials file over credentials.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', '[registry]\ntoken = "legacy"')
    await writeCredentials(home, '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toBe('legacy')
  })
})

test('skips an unparseable legacy credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }

    context.logger = createConsola({ mockFn: () => debugLogger })

    await writeCargoFile(home, 'credentials', 'not = [valid')
    await writeCredentials(home, '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('could not be parsed')
    )
  })
})

test('reads the top-level token of the legacy credentials layout', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', 'token = "legacy-top-level"')

    await expect(resolveCargoToken(context)).resolves.toBe('legacy-top-level')
  })
})

test('reads the top-level token of the legacy credentials layout from credentials.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'token = "legacy-top-level"')

    await expect(resolveCargoToken(context)).resolves.toBe('legacy-top-level')
  })
})

test('prefers the registry table token over the top-level token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      'token = "legacy-top-level"\n\n[registry]\ntoken = "registry-table"'
    )

    await expect(resolveCargoToken(context)).resolves.toBe('registry-table')
  })
})

test('suppresses the top-level token when the credentials carry an empty registry table', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'token = "legacy-top-level"\n\n[registry]')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('suppresses the top-level token when the registry table carries no token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      'token = "legacy-top-level"\n\n[registry]\ncredential-provider = "cargo:libsecret"'
    )

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('ignores a top-level token in config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config.toml', 'token = "top-level"')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('ignores credentials.toml when the legacy credentials file carries no token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', '[other]\nkey = "value"')
    await writeCredentials(home, '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})

test('reads the token from config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "config"')

    await expect(resolveCargoToken(context)).resolves.toBe('config')
  })
})

test('reads the token from the legacy config file without an extension', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config', '[registry]\ntoken = "legacy"')

    await expect(resolveCargoToken(context)).resolves.toBe('legacy')
  })
})

test('prefers the legacy config file over config.toml', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'config', '[registry]\ntoken = "legacy"')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toBe('legacy')
  })
})

test('skips an unparseable legacy config file', async () => {
  await temporaryDirectoryTask(async (home) => {
    const debugLogger = vi.fn()

    context.env = { HOME: home }

    context.logger = createConsola({ mockFn: () => debugLogger })

    await writeCargoFile(home, 'config', 'not = [valid')
    await writeCargoFile(home, 'config.toml', '[registry]\ntoken = "toml"')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)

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

    await expect(resolveCargoToken(context)).resolves.toBe('toml')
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

    await expect(resolveCargoToken(context)).resolves.toBe('project')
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

    await expect(resolveCargoToken(context)).resolves.toBe('project')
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

    await expect(resolveCargoToken(context)).resolves.toBe('project')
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

    await expect(resolveCargoToken(context)).resolves.toBe('home')
  })
})

test('reads the token from a project-level config file without an extension', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(project, 'config', '[registry]\ntoken = "project"')

    await expect(resolveCargoToken(context)).resolves.toBe('project')
  })
})

test('treats an empty CARGO_HOME as unset', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_HOME: '', HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toBe('credentials-token')
  })
})

test('uses a whitespace-only CARGO_HOME the way cargo does', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { CARGO_HOME: '   ', HOME: home }

    await writeCredentials(home, '[registry]\ntoken = "credentials-token"')

    await expect(resolveCargoToken(context)).resolves.toBe(undefined)
  })
})
