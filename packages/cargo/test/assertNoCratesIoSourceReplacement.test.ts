// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { assertNoCratesIoSourceReplacement } from '@reelout/cargo'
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

const writeConfig = async (home: string, config: string) => {
  await writeCargoFile(home, 'config.toml', config)
}

const writeCredentials = async (home: string, credentials: string) => {
  await writeCargoFile(home, 'credentials.toml', credentials)
}

beforeEach(() => {
  vi.resetAllMocks()
  resolveCargoVersion.mockResolvedValue(undefined)
})

test('passes without source configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('rejects a replaced crates.io source', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[source.crates-io]\nreplace-with = "my-mirror"\n\n[source.my-mirror]\nregistry = "sparse+https://mirror.example.com/"'
    )

    const file = path.join(home, '.cargo', 'config.toml')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      `The crates.io registry is replaced by the [source.crates-io] replace-with entry of "${file}" (or of a configuration file it includes), so remove the replacement entry, then retry the release.`
    )
  })
})

test('rejects a replaced crates.io source of a project configuration', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfig(project, '[source.crates-io]\nreplace-with = "my-mirror"')

    const file = path.join(project, '.cargo', 'config.toml')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      `replaced by the [source.crates-io] replace-with entry of "${file}"`
    )
  })
})

test('keeps the home replacement when the project adds no source', async () => {
  await temporaryDirectoryTask(async (home) => {
    const project = path.join(home, 'project')

    await mkdir(project, { recursive: true })

    context.env = { HOME: home }
    context.cwd = project

    await writeConfig(home, '[source.crates-io]\nreplace-with = "my-mirror"')

    await writeConfig(project, '[registry]\ndefault = "crates-io"')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      '[source.crates-io] replace-with entry'
    )
  })
})

test('passes the historical sparse opt-in registry', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[source.crates-io]\nregistry = "sparse+https://index.crates.io/"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('rejects a registry URL other than the crates.io index', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[source.crates-io]\nregistry = "sparse+https://mirror.example.com/"'
    )

    const file = path.join(home, '.cargo', 'config.toml')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      `replaced by the [source.crates-io] registry entry of "${file}"`
    )
  })
})

test('passes the git index URL of the configured git protocol', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registries.crates-io]\nprotocol = "git"\n\n[source.crates-io]\nregistry = "https://github.com/rust-lang/crates.io-index"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('reads the protocol from the environment variable', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = {
      CARGO_REGISTRIES_CRATES_IO_PROTOCOL: 'git',
      HOME: home,
    }

    await writeConfig(
      home,
      '[source.crates-io]\nregistry = "https://github.com/rust-lang/crates.io-index"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('rejects the sparse index URL of the configured git protocol', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registries.crates-io]\nprotocol = "git"\n\n[source.crates-io]\nregistry = "sparse+https://index.crates.io/"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      '[source.crates-io] registry entry'
    )
  })
})

test('rejects a local-registry replacement', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[source.crates-io]\nlocal-registry = "vendor"')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      '[source.crates-io] local-registry entry'
    )
  })
})

test('rejects a directory replacement', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[source.crates-io]\ndirectory = "vendor"')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      '[source.crates-io] directory entry'
    )
  })
})

test('rejects a git replacement', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[source.crates-io]\ngit = "https://example.com/crates.io-index.git"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      '[source.crates-io] git entry'
    )
  })
})

test('ignores source tables of other registries', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[source.my-mirror]\nregistry = "sparse+https://mirror.example.com/"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('ignores blank replacement entries', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, '[source.crates-io]\nreplace-with = ""')

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('treats an unparseable configuration as carrying no replacement', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, 'not = [valid')

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('rejects a replacement the credentials file contributes', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(
      home,
      '[source.crates-io]\nreplace-with = "my-mirror"'
    )

    const file = path.join(home, '.cargo', 'credentials.toml')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      `The crates.io registry is replaced by the [source.crates-io] replace-with entry of "${file}" (or of a configuration file it includes), so remove the replacement entry, then retry the release.`
    )
  })
})

test('keeps detecting a configuration replacement once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeConfig(home, '[source.crates-io]\nreplace-with = "my-mirror"')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      '[source.crates-io] replace-with entry'
    )
  })
})

test('rejects a replacement the credentials file includes', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeCredentials(home, 'include = ["extra.toml"]')

    await writeCargoFile(
      home,
      'extra.toml',
      '[source.crates-io]\nreplace-with = "my-mirror"\n\n[source.my-mirror]\nregistry = "sparse+https://mirror.example.com/"'
    )

    const file = path.join(home, '.cargo', 'credentials.toml')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      `The crates.io registry is replaced by the [source.crates-io] replace-with entry of "${file}" (or of a configuration file it includes), so remove the replacement entry, then retry the release.`
    )
  })
})

test('ignores the credentials file replacement once cargo reaches 1.101', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    resolveCargoVersion.mockResolvedValue('1.101.0')

    await writeCredentials(
      home,
      '[source.crates-io]\nreplace-with = "my-mirror"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('honors the protocol an included configuration file defines', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(home, 'include = ["extra.toml"]')

    await writeCargoFile(
      home,
      'extra.toml',
      '[registries.crates-io]\nprotocol = "git"\n\n[source.crates-io]\nregistry = "https://github.com/rust-lang/crates.io-index"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).resolves.toBe(
      undefined
    )
  })
})

test('ignores the credentials file protocol when deciding the built-in registry URL', async () => {
  await temporaryDirectoryTask(async (home) => {
    context.env = { HOME: home }

    await writeConfig(
      home,
      '[registries.crates-io]\nprotocol = "sparse"\n\n[source.crates-io]\nregistry = "https://github.com/rust-lang/crates.io-index"'
    )

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      'The crates.io registry is replaced by the [source.crates-io] registry entry'
    )

    // Cargo resolves the registry setup before it loads the
    // credentials file (verified against cargo 1.100.1), so the
    // credentials protocol changes nothing.
    await writeCredentials(home, '[registries.crates-io]\nprotocol = "git"')

    await expect(assertNoCratesIoSourceReplacement(context)).rejects.toThrow(
      'The crates.io registry is replaced by the [source.crates-io] registry entry'
    )
  })
})
