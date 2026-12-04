// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { registerSecretValues } from '@reelout/core'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import { readCargoConfigurations } from './readCargoConfigurations'
import { resolveCargoHome } from './resolveCargoHome'

/**
 * Resolve the crates.io registry token for a release.
 *
 * Reads the registry token, trimmed of surrounding whitespace, from
 * the first source that carries one: the `CARGO_REGISTRY_TOKEN`
 * environment variable, the `[registry]` token of cargo's credentials
 * file — or the top-level token of cargo's pre-1.39 credentials
 * layout, which cargo reads only while the file carries no
 * `[registry]` table, a token-less `[registry]` table suppressing it
 * (`$CARGO_HOME/credentials`, or
 * `$CARGO_HOME/credentials.toml` when the extension-less file does not
 * exist, cargo reading the extension-less file when both exist), or
 * the `[registry]` token of cargo's configuration files — the home
 * configuration (`$CARGO_HOME/config`, or `$CARGO_HOME/config.toml`
 * when the extension-less file does not exist, cargo preferring the
 * extension-less file when both exist; `CARGO_HOME` defaults to
 * `~/.cargo`) and the configuration of every `.cargo` directory
 * between the filesystem root and the working directory, deeper
 * directories overriding shallower ones, the way cargo merges them.
 * A blank value counts as unset, so a blank `CARGO_REGISTRY_TOKEN`,
 * or a blank token in a higher-precedence source, leaves a lower
 * source's token resolved, where cargo would keep the blank value —
 * the same divergence the credential-provider resolution documents.
 * The resolved token is never written or logged; it only
 * decides whether registry credentials exist and gates the
 * trusted-publishing verification path. It is not injected into any
 * `cargo` command, whose environment passes through untouched — the
 * trusted-publishing exchange token is the one injected into `cargo
 * publish` as `CARGO_REGISTRY_TOKEN`.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns The resolved token, or undefined when no credentials exist
 */
export async function resolveCargoToken(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<string | undefined> {
  const envToken = context.env.CARGO_REGISTRY_TOKEN?.trim()

  if (envToken) {
    return envToken
  }

  const cargoHome = resolveCargoHome(context.env, context.cwd)

  // Cargo reads only the extension-less credentials file when both
  // exist.
  const credentialsFile = await resolveCargoConfigurationFile(
    cargoHome,
    'credentials'
  )

  const credentials = await readCargoConfigurationFile(context, credentialsFile)

  // The credentials file may predate the `[registry]` table layout and
  // carry its token at the top level, which cargo still reads — but
  // only while the file carries no `[registry]` table: cargo migrates
  // the top-level token into `[registry]` only when that table is
  // absent, so a `[registry]` table without a token suppresses the
  // top-level token instead of leaving it as a fallback.
  const credentialsToken =
    credentials?.registry !== undefined
      ? readRegistryToken(credentials)
      : readTopLevelToken(credentials)

  if (credentialsToken) {
    registerSecretValues(credentialsToken)

    return credentialsToken
  }

  // Deeper configuration files override shallower ones, so keep the
  // last token seen while walking from cargo's home toward the working
  // directory.
  let token: string | undefined

  for (const { data } of await readCargoConfigurations(context)) {
    token = readRegistryToken(data) ?? token
  }

  if (token) {
    registerSecretValues(token)
  }

  return token
}

/**
 * Read the `[registry]` token from parsed cargo configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The trimmed token, or undefined when the data carries none
 */
function readRegistryToken(
  data: Record<string, unknown> | undefined
): string | undefined {
  const registry = data?.registry

  const token =
    typeof registry === 'object' && registry !== null
      ? (registry as { token?: unknown }).token
      : undefined

  return typeof token === 'string' && token.trim() ? token.trim() : undefined
}

/**
 * Read the top-level token of parsed cargo credentials data.
 *
 * Cargo's original credentials layout stored the token at the top
 * level, and cargo still reads it as the registry token.
 *
 * @param data The parsed TOML data of a cargo credentials file
 * @returns The trimmed token, or undefined when the data carries none
 */
function readTopLevelToken(
  data: Record<string, unknown> | undefined
): string | undefined {
  const token = data?.token

  return typeof token === 'string' && token.trim() ? token.trim() : undefined
}
