// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CargoRegistryContext } from './cargoRegistryContext'
import { readsCredentialsRegistryConfig } from './credentialsRegistryConfig'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import type { CargoConfiguration } from './readCargoConfigurations'
import { resolveCargoHome } from './resolveCargoHome'
import { resolveCargoVersion } from './resolveCargoVersion'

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
 * undefined when the file, one of its includes, or the TOML itself
 * cannot be read, the whole-file policy the configuration read
 * applies — or undefined once the installed cargo ignores the
 * credentials file's registry configuration
 */
export async function readCargoCredentialsAsConfig(
  context: CargoRegistryContext
): Promise<CargoConfiguration | undefined> {
  const version = await resolveCargoVersion(context)

  if (!readsCredentialsRegistryConfig(version)) {
    return undefined
  }

  const file = await resolveCargoCredentialsFile(
    resolveCargoHome(context.env, context.cwd)
  )

  return { file, data: await readCargoConfigurationFile(context, file) }
}

/**
 * Resolve the credentials file of the cargo home the way cargo
 * resolves it.
 *
 * Finds `credentials` or `credentials.toml` in the cargo home the way
 * cargo finds its credential file: the file without the `.toml`
 * extension is preferred when both exist.
 *
 * @param cargoHome The cargo home directory
 * @returns The resolved credentials file
 */
export function resolveCargoCredentialsFile(
  cargoHome: string
): Promise<string> {
  return resolveCargoConfigurationFile(cargoHome, 'credentials')
}
