// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { readCargoCredentialsAsConfig } from './readCargoCredentialsAsConfig'
import { readCargoConfigurations } from './readCargoConfigurations'

/** A `[registry]` default entry found in a cargo configuration file. */
interface ConfiguredDefaultRegistry {
  name: string
  file: string
}

/**
 * Assert that cargo's default registry resolves to crates.io.
 *
 * `cargo publish` without `--registry` or `--index` publishes to the
 * default registry — the `CARGO_REGISTRY_DEFAULT` environment variable
 * or the `[registry]` default entry of the cargo configuration — while
 * the whole release pipeline probes and exchanges tokens against
 * crates.io. The configuration is discovered the way cargo discovers
 * it: `CARGO_REGISTRY_DEFAULT` decides alone when set, and otherwise
 * the `[registry]` default entry is collected from `$CARGO_HOME`'s
 * `config.toml` or legacy extension-less `config` file and from every
 * `.cargo` directory between the working directory and the filesystem
 * root, with the legacy extension-less file taking priority over
 * `config.toml` of the same directory when both exist and deeper
 * directories overriding shallower ones — every file following its
 * `include` entries the way cargo follows them — and from the
 * credentials file while the installed cargo reads registry
 * configuration from it (`cargo --version`, cached per release;
 * cargo 1.101 stops reading it, keeping only its token), its `[registry]`
 * default entry overriding the configuration's, because cargo, through
 * 1.100, merges the credentials file over the configuration. A default
 * registry other than crates.io fails the release before anything is
 * published, because passing `--registry crates-io` would break cargo
 * releases older than 1.66 and `--index` would require the registry
 * token on the command line. A configuration file that is missing,
 * unreadable, or unparseable is treated as carrying no default
 * registry.
 *
 * @param context Release context containing environment, working
 * directory, logger, and the optional abort signal
 * @returns A promise that resolves when the default registry is crates.io
 */
export async function assertCratesIoDefaultRegistry(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'> &
    Partial<Pick<ReleaseContext, 'signal'>>
): Promise<void> {
  const envDefault = context.env.CARGO_REGISTRY_DEFAULT?.trim()

  if (envDefault) {
    assertCratesIo(envDefault, 'Unset CARGO_REGISTRY_DEFAULT')

    return
  }

  const configured = await findConfiguredDefaultRegistry(context)

  if (configured) {
    assertCratesIo(
      configured.name,
      `Remove the [registry] default entry from "${configured.file}" or the configuration file it includes`
    )
  }
}

/**
 * Find the effective `[registry]` default entry of the cargo
 * configuration, following cargo's configuration discovery.
 *
 * @param context Release context containing environment, working
 * directory, logger, and the optional abort signal
 * @returns The effective default registry and its configuration file,
 * or undefined when no configuration carries one
 */
async function findConfiguredDefaultRegistry(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'> &
    Partial<Pick<ReleaseContext, 'signal'>>
): Promise<ConfiguredDefaultRegistry | undefined> {
  let configured: ConfiguredDefaultRegistry | undefined

  for (const { file, data } of await readCargoConfigurations(context)) {
    const name = readRegistryDefault(data)

    if (name !== undefined) {
      configured = { name, file }
    }
  }

  // The credentials file overlays the configuration while cargo reads
  // it, so its default entry wins; readCargoCredentialsAsConfig owns
  // the version details.
  const credentials = await readCargoCredentialsAsConfig(context)

  if (credentials?.data !== undefined) {
    const name = readRegistryDefault(credentials.data)

    if (name !== undefined) {
      return { name, file: credentials.file }
    }
  }

  return configured
}

/**
 * Read the `[registry]` default entry of parsed cargo configuration
 * data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The trimmed default registry name, or undefined when the
 * data carries none
 */
function readRegistryDefault(
  data: Record<string, unknown> | undefined
): string | undefined {
  const registry = data?.registry

  const defaultRegistry =
    typeof registry === 'object' && registry !== null
      ? (registry as { default?: unknown }).default
      : undefined

  return typeof defaultRegistry === 'string' && defaultRegistry.trim()
    ? defaultRegistry.trim()
    : undefined
}

/**
 * Assert that a configured default registry name is crates.io.
 *
 * @param name The configured default registry name
 * @param remedy The action that restores the crates.io default
 * @throws If the default registry name is not crates.io
 */
function assertCratesIo(name: string, remedy: string): void {
  if (name === 'crates-io') {
    return
  }

  throw new Error(
    `The cargo default registry is set to "${name}" instead of crates.io: ReelOut publishes crates to crates.io only. ${remedy}, then retry the release.`
  )
}
