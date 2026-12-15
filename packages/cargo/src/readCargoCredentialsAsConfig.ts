// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { ignoresCredentialsRegistryConfig } from './ignoresCredentialsRegistryConfig'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import { resolveCargoHome } from './resolveCargoHome'
import { resolveCargoVersion } from './resolveCargoVersion'

/** The credentials file of the cargo home, with its parsed data. */
export interface CargoCredentialsAsConfig {
  file: string
  data: Record<string, unknown> | undefined
}

/**
 * Read cargo's credentials file as configuration, while the installed
 * cargo still merges registry configuration from it.
 *
 * Resolves the credentials file of the cargo home directory the way
 * cargo resolves it — `$CARGO_HOME/credentials`, or
 * `$CARGO_HOME/credentials.toml` when the extension-less file does not
 * exist, cargo reading the extension-less file when both exist — and
 * reads it as a configuration file, its `include` entries followed.
 *
 * Cargo, through 1.100, merges the credentials file over the
 * configuration per top-level key: a key both define merges with the
 * credentials leaves winning, and a key only one defines keeps its
 * value. Cargo 1.101 stops reading registry configuration from the
 * credentials file, keeping only its token, so the resolution probes
 * the installed cargo's version (`cargo --version`, cached per
 * release) and resolves undefined once the version reaches 1.101,
 * matching what that cargo reads. A nightly from before the change
 * landed still reads registry configuration from the credentials
 * file, and the version probe cannot tell it from a nightly that
 * carries the change, so nightlies are approximated by their version
 * alone. A version the probe cannot resolve keeps the credentials
 * file contributing, erring toward the configuration a pre-1.101
 * cargo reads.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger, with the optional abort signal
 * @returns The credentials file and its parsed TOML data — the data
 * undefined when the file is missing, unreadable, or not valid TOML —
 * or undefined once the installed cargo ignores the credentials file's
 * registry configuration
 */
export async function readCargoCredentialsAsConfig(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'> &
    Partial<Pick<ReleaseContext, 'signal'>>
): Promise<CargoCredentialsAsConfig | undefined> {
  const version = await resolveCargoVersion(context)

  if (version !== undefined && ignoresCredentialsRegistryConfig(version)) {
    return undefined
  }

  const cargoHome = resolveCargoHome(context.env, context.cwd)

  // Cargo reads only the extension-less credentials file when both
  // exist.
  const file = await resolveCargoConfigurationFile(cargoHome, 'credentials')

  return { file, data: await readCargoConfigurationFile(context, file) }
}
