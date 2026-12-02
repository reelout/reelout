// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { hasCargoCredentialProvider } from '@reelout/cargo'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const osHome = vi.hoisted(() => ({ dir: '/nonexistent-home' }))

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

const writeConfig = async (home: string, config: string) => {
  await writeCargoFile(home, 'config.toml', config)
}

beforeEach(() => {
  vi.resetAllMocks()
})

test('detects the CARGO_REGISTRY_CREDENTIAL_PROVIDER environment variable', async () => {
  context.env = { CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:macos-keychain' }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
})

test('ignores a whitespace-only CARGO_REGISTRY_CREDENTIAL_PROVIDER', async () => {
  context.env = { CARGO_REGISTRY_CREDENTIAL_PROVIDER: '   ' }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('ignores a CARGO_REGISTRY_CREDENTIAL_PROVIDER naming cargo:token', async () => {
  context.env = { CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:token' }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('detects a credential provider in the credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('detects a credential-provider array in the credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = ["my-provider", "--flag"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('ignores a blank credential provider in the credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ncredential-provider = ""')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores a credential provider naming cargo:token in the credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:token"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores a credential-provider array naming only cargo:token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = ["cargo:token"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('detects a credential-provider array with an entry beyond cargo:token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = ["cargo:token", "cargo:libsecret"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('ignores a credential-provider array of blank entries', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, '[registry]\ncredential-provider = ["", ""]')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('reads the legacy extension-less credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(
      home,
      'credentials',
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('ignores a credential provider in credentials.toml when the extension-less credentials file exists', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCargoFile(home, 'credentials', 'token = "my-token"')

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('detects a credential provider in the home configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('detects a credential provider in a project configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ncredential-provider = "cargo:libsecret"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('does not detect the pre-1.74 credential-process key', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\ncredential-process = "my-process"')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('does not detect a credential-alias table alone', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[credential-alias]\nmy-alias = "my-provider --flag"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('detects the CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS environment variable', async () => {
  context.env = {
    CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS: 'cargo:macos-keychain',
  }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
})

test('splits the global providers environment variable on whitespace', async () => {
  context.env = {
    CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS:
      '  cargo:macos-keychain  cargo:libsecret  ',
  }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
})

test('ignores a global providers environment variable naming only cargo:token', async () => {
  context.env = {
    CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS: 'cargo:token',
  }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('ignores a whitespace-only global providers environment variable', async () => {
  context.env = { CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS: '   ' }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('detects a global credential provider beyond cargo:token in the configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:macos-keychain"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('detects a global credential provider in the credentials file', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:wincred"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('ignores a global providers list naming only cargo:token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:token"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores an empty global providers list', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\nglobal-credential-providers = []')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('merges global providers across the environment and the configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = {
      CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS: 'cargo:macos-keychain',
      HOME: home,
    }

    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:token"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('merges global providers across the credentials and configuration files', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:macos-keychain"]'
    )
    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:token"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('ignores non-string global provider entries', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = [123, true]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('returns false without any provider configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('returns false when the configuration is unparseable', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, 'not = [valid')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})
