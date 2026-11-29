// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import path from 'node:path'
import { readCargoConfigurationFile } from './readCargoConfigurationFile'
import { resolveCargoHome } from './resolveCargoHome'

/**
 * Resolve the crates.io registry token for a release.
 *
 * Reads the registry token, trimmed of surrounding whitespace, from
 * the first source that carries one, mirroring cargo's credential
 * resolution order: the `CARGO_REGISTRY_TOKEN` environment variable,
 * the `[registry]` table of the legacy cargo credentials file
 * (`$CARGO_HOME/credentials`), of `$CARGO_HOME/credentials.toml`, or
 * of `$CARGO_HOME/config.toml` (`$CARGO_HOME` defaults to `~/.cargo`,
 * and cargo's legacy `config` file without an extension is not read).
 * A missing source is skipped silently, and a source that cannot be
 * read or parsed is skipped with a debug message. The resolved token
 * is never written or logged; it only decides whether registry
 * credentials exist and gates the trusted-publishing verification
 * path. It is not injected into any `cargo` command, whose environment
 * passes through untouched — the trusted-publishing exchange token is
 * the one injected into `cargo publish` as `CARGO_REGISTRY_TOKEN`.
 *
 * @param context Release context containing environment variables and logger
 * @returns The resolved token, or undefined when no credentials exist
 */
export async function resolveCargoToken(
  context: Pick<ReleaseContext, 'env' | 'logger'>
): Promise<string | undefined> {
  const envToken = context.env.CARGO_REGISTRY_TOKEN?.trim()

  if (envToken) {
    return envToken
  }

  const cargoHome = resolveCargoHome(context.env)

  const tokenFiles = [
    path.join(cargoHome, 'credentials'),
    path.join(cargoHome, 'credentials.toml'),
    path.join(cargoHome, 'config.toml'),
  ]

  for (const tokenFile of tokenFiles) {
    const token = readRegistryToken(
      await readCargoConfigurationFile(context, tokenFile)
    )

    if (token) {
      return token
    }
  }

  return undefined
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
