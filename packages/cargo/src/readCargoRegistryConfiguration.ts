// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CargoRegistryContext } from './cargoRegistryContext'
import type { CargoConfiguration } from './readCargoConfigurations'
import { readCargoConfigurations } from './readCargoConfigurations'
import { readCargoCredentialsAsConfig } from './readCargoCredentialsAsConfig'

/** The configuration a cargo registry check consumes, once read. */
export interface CargoRegistryConfiguration {
  configurations: CargoConfiguration[]
  credentials: CargoConfiguration | undefined
}

/**
 * Read the configuration the cargo registry checks consume.
 *
 * Cargo, through 1.100, merges the credentials file's keys into the
 * configuration leaf by leaf, credentials leaves winning — but only
 * once cargo loads the credentials file, so only the checks cargo
 * reads after that load see the overlay; `readCargoCredentialsAsConfig`
 * owns the version details. A check reads the credentials value first
 * where cargo would, and the merged configuration files otherwise.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger, with the optional abort signal
 * @returns The configuration files in discovery order, and the
 * credentials file, undefined once the installed cargo ignores the
 * credentials file's registry configuration
 */
export async function readCargoRegistryConfiguration(
  context: CargoRegistryContext
): Promise<CargoRegistryConfiguration> {
  return {
    configurations: await readCargoConfigurations(context),
    credentials: await readCargoCredentialsAsConfig(context),
  }
}
