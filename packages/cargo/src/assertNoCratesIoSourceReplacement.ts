// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { readCargoCredentialsAsConfig } from './readCargoCredentialsAsConfig'
import { readCargoConfigurations } from './readCargoConfigurations'

/** The crates.io index URL of cargo's default sparse registry protocol. */
const CRATES_IO_SPARSE_INDEX_URL = 'sparse+https://index.crates.io/'

/** The crates.io index URL of cargo's legacy git registry protocol. */
const CRATES_IO_GIT_INDEX_URL = 'https://github.com/rust-lang/crates.io-index'

/**
 * The `[source.crates-io]` entries that replace the crates.io registry
 * with another source.
 */
const REPLACEMENT_KEYS = [
  'replace-with',
  'local-registry',
  'directory',
  'git',
] as const

/** A `[source.crates-io]` entry that replaces the crates.io registry. */
interface CratesIoSourceReplacement {
  key: string
  file: string
}

/**
 * Assert that the cargo configuration replaces none of the crates.io
 * registry source.
 *
 * `cargo publish` without `--registry` or `--index` refuses to run
 * when the crates.io source is replaced: cargo resolves the registry
 * through the `[source.crates-io]` table and fails with a replacement
 * error instead of publishing. A replaced crates.io source therefore
 * fails the release before anything is published, because removing the
 * replacement is the only way to publish to crates.io. The
 * replacement is detected the way cargo resolves it: the
 * `[source.crates-io]` tables of `$CARGO_HOME`'s configuration file
 * and of every `.cargo` directory between the filesystem root and the
 * working directory merge, deeper directories overriding shallower
 * ones, every file following its `include` entries the way cargo
 * follows them, and the credentials file contributes its entries
 * while the installed cargo reads registry configuration from it
 * (`cargo --version`, cached per release; cargo 1.101 stops reading
 * it, keeping only its token), overriding the configuration's,
 * because cargo, through 1.100, merges the credentials file over the
 * configuration. A `replace-with`, `local-registry`, `directory`, or
 * `git` entry replaces the registry, while a `registry` entry replaces it
 * unless it names the built-in crates.io index URL of the configured
 * protocol — `sparse+https://index.crates.io/` for the default sparse
 * protocol, `https://github.com/rust-lang/crates.io-index` for the
 * `git` protocol of the `registries.crates-io.protocol` entry or the
 * `CARGO_REGISTRIES_CRATES_IO_PROTOCOL` environment variable — so the
 * historical sparse opt-in configuration keeps working. The `[source]`
 * table supports no environment variables, and a configuration file
 * that is missing, unreadable, or unparseable is treated as carrying
 * no source replacement.
 *
 * @param context Release context containing environment, working
 * directory, logger, and the optional abort signal
 * @returns A promise that resolves when the crates.io source is not
 * replaced
 */
export async function assertNoCratesIoSourceReplacement(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'> &
    Partial<Pick<ReleaseContext, 'signal'>>
): Promise<void> {
  const replacement = await findCratesIoSourceReplacement(context)

  if (replacement) {
    throw new Error(
      `The crates.io registry is replaced by the [source.crates-io] ${replacement.key} entry of "${replacement.file}" (or of a configuration file it includes), so remove the replacement entry, then retry the release.`
    )
  }
}

/**
 * Find the `[source.crates-io]` entry that replaces the crates.io
 * registry, if any.
 *
 * @param context Release context containing environment, working
 * directory, logger, and the optional abort signal
 * @returns The replacing entry and its configuration file, or
 * undefined when the crates.io source is not replaced
 */
async function findCratesIoSourceReplacement(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'> &
    Partial<Pick<ReleaseContext, 'signal'>>
): Promise<CratesIoSourceReplacement | undefined> {
  const entries = new Map<string, { value: unknown; file: string }>()

  let protocol: string | undefined

  for (const { file, data } of await readCargoConfigurations(context)) {
    collectCratesIoSourceEntries(entries, data, file)

    const configuredProtocol = readRegistriesCratesIoProtocol(data)

    if (configuredProtocol !== undefined) {
      protocol = configuredProtocol
    }
  }

  // The credentials file overlays the configuration while cargo reads
  // it, so its entries win; readCargoCredentialsAsConfig owns the
  // version details.
  const credentials = await readCargoCredentialsAsConfig(context)

  if (credentials?.data !== undefined) {
    collectCratesIoSourceEntries(entries, credentials.data, credentials.file)

    const credentialsProtocol = readRegistriesCratesIoProtocol(credentials.data)

    if (credentialsProtocol !== undefined) {
      protocol = credentialsProtocol
    }
  }

  const envProtocol = context.env.CARGO_REGISTRIES_CRATES_IO_PROTOCOL?.trim()

  if (envProtocol) {
    protocol = envProtocol
  }

  for (const key of REPLACEMENT_KEYS) {
    const entry = entries.get(key)

    if (typeof entry?.value === 'string' && entry.value.trim()) {
      return { key, file: entry.file }
    }
  }

  const registry = entries.get('registry')

  const builtinUrl =
    protocol === 'git' ? CRATES_IO_GIT_INDEX_URL : CRATES_IO_SPARSE_INDEX_URL

  if (
    registry &&
    typeof registry.value === 'string' &&
    registry.value.trim() &&
    registry.value.trim() !== builtinUrl
  ) {
    return { key: 'registry', file: registry.file }
  }

  return undefined
}

/**
 * Collect the replacement entries and the registry URL of the
 * `[source.crates-io]` table of parsed cargo configuration data.
 *
 * @param entries The collected entries, keyed by their entry name
 * @param data The parsed TOML data of a cargo configuration file
 * @param file The configuration file the data was read from
 */
function collectCratesIoSourceEntries(
  entries: Map<string, { value: unknown; file: string }>,
  data: Record<string, unknown> | undefined,
  file: string
): void {
  const source = readSourceTable(data, 'crates-io')

  for (const key of REPLACEMENT_KEYS) {
    if (key in source) {
      entries.set(key, { value: source[key], file })
    }
  }

  const registry = readSourceEntry(source, 'registry')

  if (registry !== undefined) {
    entries.set('registry', { value: registry, file })
  }
}

/**
 * Read a named table of the `[source]` table of parsed cargo
 * configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @param name The name of the source table
 * @returns The named source table, or an empty record when the data
 * carries none
 */
function readSourceTable(
  data: Record<string, unknown> | undefined,
  name: string
): Record<string, unknown> {
  const source = data?.source

  const table =
    typeof source === 'object' && source !== null
      ? (source as Record<string, unknown>)[name]
      : undefined

  return typeof table === 'object' && table !== null
    ? (table as Record<string, unknown>)
    : {}
}

/**
 * Read an entry of a `[source]` table of parsed cargo configuration
 * data.
 *
 * @param source The named source table of a cargo configuration file
 * @param key The kebab-case key of the entry
 * @returns The entry value, or undefined when the table carries none
 */
function readSourceEntry(
  source: Record<string, unknown>,
  key: string
): unknown {
  return key in source ? source[key] : undefined
}

/**
 * Read the `registries.crates-io.protocol` entry of parsed cargo
 * configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The trimmed protocol, or undefined when the data carries
 * none
 */
function readRegistriesCratesIoProtocol(
  data: Record<string, unknown> | undefined
): string | undefined {
  const registries = data?.registries

  const table =
    typeof registries === 'object' && registries !== null
      ? (registries as Record<string, unknown>)['crates-io']
      : undefined

  const protocol =
    typeof table === 'object' && table !== null
      ? (table as Record<string, unknown>).protocol
      : undefined

  return typeof protocol === 'string' && protocol.trim()
    ? protocol.trim()
    : undefined
}
