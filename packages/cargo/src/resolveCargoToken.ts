// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { ignoresCredentialsRegistryConfig } from './ignoresCredentialsRegistryConfig'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import { readCargoConfigurations } from './readCargoConfigurations'
import { resolveCargoHome } from './resolveCargoHome'
import { resolveCargoVersion } from './resolveCargoVersion'

/**
 * The resolution of the crates.io registry token.
 *
 * - `resolved`: a source carries a registry token, trimmed of
 *   surrounding whitespace, naming the source the same way the
 *   `blank` resolution does.
 * - `blank`: the highest-precedence source that defines a token
 *   carries a blank one, which shadows the lower-precedence sources
 *   the same way cargo's configuration merging keeps it.
 * - `missing`: no source defines a registry token.
 */
export type CargoTokenResolution =
  | { status: 'resolved'; token: string; source: string }
  | { status: 'blank'; source: string }
  | { status: 'missing' }

/**
 * The internal result of reading a token from a single source.
 */
type TokenLookup =
  | { status: 'resolved'; token: string }
  | { status: 'blank' }
  | { status: 'absent' }

/**
 * Resolve the crates.io registry token for a release.
 *
 * Reads the registry token from the first source that defines one:
 * the `CARGO_REGISTRY_TOKEN` environment variable, the `[registry]`
 * token of cargo's credentials file — or the top-level token of
 * cargo's pre-1.39 credentials layout, which cargo reads only while
 * the file carries no `[registry]` table, a token-less `[registry]`
 * table suppressing it (`$CARGO_HOME/credentials`, or
 * `$CARGO_HOME/credentials.toml` when the extension-less file does not
 * exist, cargo reading the extension-less file when both exist) — or
 * the `[registry]` token of cargo's configuration files — the home
 * configuration (`$CARGO_HOME/config`, or `$CARGO_HOME/config.toml`
 * when the extension-less file does not exist, cargo preferring the
 * extension-less file when both exist; `CARGO_HOME` defaults to
 * `~/.cargo`) and the configuration of every `.cargo` directory
 * between the filesystem root and the working directory, deeper
 * directories overriding shallower ones, the way cargo merges them.
 * Every file follows its `include` entries the way cargo follows them,
 * recursively, except the credentials file once the installed cargo
 * reaches 1.101 (`cargo --version`, cached per release), which stops
 * processing the credentials file's includes while reading its token,
 * matching what that cargo reads; an unresolved cargo version keeps
 * the includes, erring toward the token a pre-1.101 cargo reads. A
 * defined-but-blank value no longer falls through to a
 * lower-precedence source: cargo's merging keeps the blank value, so
 * the resolution reports it as `blank`, naming the source that
 * carries it, and the caller decides how to surface it. The resolved
 * token is never written or logged; it only decides whether registry
 * credentials exist and gates the trusted-publishing verification
 * path. It is not injected into any `cargo` command, whose
 * environment passes through untouched — the trusted-publishing
 * exchange token is the one injected into `cargo publish` as
 * `CARGO_REGISTRY_TOKEN`.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger, with the optional abort signal
 * @returns The resolution of the registry token: resolved with the
 * token and the source it was resolved from, blank with the source
 * that carries a blank token, or missing
 */
export async function resolveCargoToken(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'> &
    Partial<Pick<ReleaseContext, 'signal'>>
): Promise<CargoTokenResolution> {
  const envToken = context.env.CARGO_REGISTRY_TOKEN

  if (envToken !== undefined) {
    const token = envToken.trim()

    return token
      ? {
          status: 'resolved',
          token,
          source: 'CARGO_REGISTRY_TOKEN environment variable',
        }
      : {
          status: 'blank',
          source: 'CARGO_REGISTRY_TOKEN environment variable',
        }
  }

  const cargoHome = resolveCargoHome(context.env, context.cwd)

  // Cargo reads only the extension-less credentials file when both
  // exist.
  const credentialsFile = await resolveCargoConfigurationFile(
    cargoHome,
    'credentials'
  )

  // Cargo, through 1.100, follows the credentials file's `include`
  // entries while reading its token; cargo 1.101 stops processing
  // them, keeping the token of the file itself, and an unresolved
  // cargo version keeps them, erring toward the token a pre-1.101
  // cargo reads.
  const version = await resolveCargoVersion(context)

  const credentials = await readCargoConfigurationFile(
    context,
    credentialsFile,
    {
      includes:
        version === undefined || !ignoresCredentialsRegistryConfig(version),
    }
  )

  // The credentials file may predate the `[registry]` table layout and
  // carry its token at the top level, which cargo still reads — but
  // only while the file carries no `[registry]` table: cargo migrates
  // the top-level token into `[registry]` only when that table is
  // absent, so a `[registry]` table without a token suppresses the
  // top-level token instead of leaving it as a fallback.
  const usesRegistryTable = credentials?.registry !== undefined

  const credentialsToken = usesRegistryTable
    ? readRegistryToken(credentials)
    : readTopLevelToken(credentials)

  if (credentialsToken.status === 'resolved') {
    return {
      status: 'resolved',
      token: credentialsToken.token,
      source: usesRegistryTable
        ? `[registry] token of the credentials file "${credentialsFile}"`
        : `top-level token of the credentials file "${credentialsFile}"`,
    }
  }

  if (credentialsToken.status === 'blank') {
    return {
      status: 'blank',
      source: usesRegistryTable
        ? `[registry] token of the credentials file "${credentialsFile}"`
        : `top-level token of the credentials file "${credentialsFile}"`,
    }
  }

  // Deeper configuration files override shallower ones, so the last
  // definition wins — including a blank one, which shadows the
  // shallower tokens the same way cargo's per-key merge keeps it.
  let configToken: TokenLookup = { status: 'absent' }

  let configFile: string | undefined

  for (const { file, data } of await readCargoConfigurations(context)) {
    const token = readRegistryToken(data)

    if (token.status !== 'absent') {
      configToken = token
      configFile = file
    }
  }

  if (configFile !== undefined && configToken.status !== 'absent') {
    return configToken.status === 'resolved'
      ? {
          status: 'resolved',
          token: configToken.token,
          source: `[registry] token of the cargo configuration file "${configFile}"`,
        }
      : {
          status: 'blank',
          source: `[registry] token of the cargo configuration file "${configFile}"`,
        }
  }

  return { status: 'missing' }
}

/**
 * Read the `[registry]` token from parsed cargo configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The token lookup: resolved with the trimmed token, blank
 * when the token is defined but empty, or absent when the data
 * carries none
 */
function readRegistryToken(
  data: Record<string, unknown> | undefined
): TokenLookup {
  const registry = data?.registry

  const token =
    typeof registry === 'object' && registry !== null
      ? (registry as { token?: unknown }).token
      : undefined

  return readTokenValue(token)
}

/**
 * Read the top-level token of parsed cargo credentials data.
 *
 * Cargo's original credentials layout stored the token at the top
 * level, and cargo still reads it as the registry token.
 *
 * @param data The parsed TOML data of a cargo credentials file
 * @returns The token lookup: resolved with the trimmed token, blank
 * when the token is defined but empty, or absent when the data
 * carries none
 */
function readTopLevelToken(
  data: Record<string, unknown> | undefined
): TokenLookup {
  return readTokenValue(data?.token)
}

/**
 * Read a raw token value into a token lookup.
 *
 * @param token The raw token value read from a source
 * @returns The token lookup: resolved with the trimmed token, blank
 * when the value is a defined-but-empty string, or absent when the
 * value is missing or not a string
 */
function readTokenValue(token: unknown): TokenLookup {
  if (typeof token !== 'string') {
    return { status: 'absent' }
  }

  const trimmed = token.trim()

  return trimmed ? { status: 'resolved', token: trimmed } : { status: 'blank' }
}
