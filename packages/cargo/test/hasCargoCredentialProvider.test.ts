// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  hasCargoCredentialProvider,
  usesCargoTokenProvider,
} from '@reelout/cargo'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const osHome = vi.hoisted(() => ({ dir: '/nonexistent-home' }))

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

const writeConfig = async (home: string, config: string) => {
  await writeCargoFile(home, 'config.toml', config)
}

beforeEach(() => {
  vi.resetAllMocks()
  resolveCargoVersion.mockResolvedValue(undefined)
})

test('detects the CARGO_REGISTRY_CREDENTIAL_PROVIDER environment variable', async () => {
  context.env = { CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:macos-keychain' }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
})

test('ignores a whitespace-only CARGO_REGISTRY_CREDENTIAL_PROVIDER', async () => {
  context.env = { CARGO_REGISTRY_CREDENTIAL_PROVIDER: '   ' }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('takes the first token of the environment credential provider as the provider', async () => {
  context.env = {
    CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:token --ignored-flag',
  }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('ignores the global providers environment variable when the environment names a specific provider', async () => {
  context.env = {
    CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:token',
    CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS: 'cargo:libsecret',
  }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
})

test('ignores the configuration credential provider when the environment names a specific provider', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = {
      CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:token',
      HOME: home,
    }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:libsecret"'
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

test('lets a project configuration replace the home configuration credential provider', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:libsecret"'
    )
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ncredential-provider = "cargo:token"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('detects a project credential provider that replaces the home configuration built-in', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfig(home, '[registry]\ncredential-provider = "cargo:token"')
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ncredential-provider = "cargo:libsecret"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('ignores the global provider list when a specific credential provider is configured', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:token"\nglobal-credential-providers = ["cargo:libsecret"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)

    await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
  })
})

test('detects a specific credential provider alongside a global provider list', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:libsecret"\nglobal-credential-providers = ["cargo:token"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)

    await expect(usesCargoTokenProvider(context)).resolves.toBe(false)
  })
})

test('detects a credential-provider array with a provider beyond cargo:token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = ["my-provider", "--flag"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('takes the first element of a credential-provider array as the provider', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = ["cargo:token", "cargo:libsecret"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores a credential-provider array naming only cargo:token', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\ncredential-provider = ["cargo:token"]')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores a credential-provider array of blank entries', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\ncredential-provider = ["", ""]')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores a blank credential provider in the configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\ncredential-provider = ""')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('ignores a blank credential provider in a higher-precedence configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:libsecret"'
    )
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\ncredential-provider = ""'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)

    await expect(usesCargoTokenProvider(context)).resolves.toBe(false)
  })
})

test('ignores a credential provider naming cargo:token in the configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\ncredential-provider = "cargo:token"')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('takes the first token of a string credential provider as the provider', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:token --ignored-flag"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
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

test('detects a credential provider in the legacy extension-less credentials file', async () => {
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

    await writeCargoFile(
      home,
      'credentials',
      '[registry]\ntoken = "crates-token"'
    )
    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('prefers the credentials file credential provider over the configuration one', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )
    await writeConfig(home, '[registry]\ncredential-provider = "cargo:token"')

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)

    await expect(usesCargoTokenProvider(context)).resolves.toBe(false)
  })
})

test('merges the credentials file global list into the configuration', async () => {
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

    await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
  })
})

test('keeps reading the credentials file provider through cargo 1.100', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.100.1')

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('skips the credentials file provider once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('treats cargo 1.101 nightlies as ignoring the credentials file provider', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0-nightly')

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('skips the credentials file global provider list once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeCredentials(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:macos-keychain"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('keeps detecting a configuration provider once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('falls back to the credentials file when the cargo version cannot be resolved', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue(undefined)

    await writeCredentials(
      home,
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('detects a credential provider an included configuration file contributes', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, 'include = ["other.toml"]')
    await writeCargoFile(
      home,
      'other.toml',
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('detects a credential provider the credentials file includes', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'include = ["other.toml"]')
    await writeCargoFile(
      home,
      'other.toml',
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)
  })
})

test('does not detect a provider the credentials file includes once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeCredentials(home, 'include = ["other.toml"]')
    await writeCargoFile(
      home,
      'other.toml',
      '[registry]\ncredential-provider = "cargo:macos-keychain"'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(false)
  })
})

test('does not detect the pre-1.73 credential-process key', async () => {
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
      '  cargo:token  cargo:macos-keychain  ',
  }

  await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)

  await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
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

test('merges global provider lists across the home and project configurations', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:token"]'
    )
    await writeCargoFile(
      project,
      'config.toml',
      '[registry]\nglobal-credential-providers = ["cargo:libsecret"]'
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

test('uses the built-in token provider without provider configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
  })
})

test('uses the built-in token provider when the environment names it specifically', async () => {
  context.env = { CARGO_REGISTRY_CREDENTIAL_PROVIDER: 'cargo:token' }

  await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
})

test('does not use the token provider when the global list names only another provider', async () => {
  context.env = {
    CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS: 'cargo:libsecret',
  }

  await expect(usesCargoTokenProvider(context)).resolves.toBe(false)
})

test('uses the token provider alongside another provider in a mixed global list', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\nglobal-credential-providers = ["cargo:libsecret", "cargo:token"]'
    )

    await expect(hasCargoCredentialProvider(context)).resolves.toBe(true)

    await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
  })
})

test('uses the token provider when the configuration names it specifically', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[registry]\ncredential-provider = "cargo:token"')

    await expect(usesCargoTokenProvider(context)).resolves.toBe(true)
  })
})

test('does not use the token provider when the configuration names another provider', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registry]\ncredential-provider = "cargo:libsecret"'
    )

    await expect(usesCargoTokenProvider(context)).resolves.toBe(false)
  })
})
