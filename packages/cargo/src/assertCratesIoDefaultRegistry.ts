// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import path from 'node:path'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import { resolveCargoHome } from './resolveCargoHome'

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
 * directories overriding shallower ones. A default registry other than crates.io fails the release before
 * anything is published, because passing `--registry crates-io` would
 * break cargo releases older than 1.66 and `--index` would require the
 * registry token on the command line. A configuration file that is
 * missing, unreadable, or unparseable is treated as carrying no
 * default registry.
 *
 * @param context Release context containing environment, working
 * directory, and logger
 * @returns A promise that resolves when the default registry is crates.io
 */
export async function assertCratesIoDefaultRegistry(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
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
      `Remove the [registry] default entry from "${configured.file}"`
    )
  }
}

/**
 * Find the effective `[registry]` default entry of the cargo
 * configuration, following cargo's configuration discovery.
 *
 * @param context Release context containing environment, working
 * directory, and logger
 * @returns The effective default registry and its configuration file,
 * or undefined when no configuration carries one
 */
async function findConfiguredDefaultRegistry(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<ConfiguredDefaultRegistry | undefined> {
  const directories = [
    resolveCargoHome(context.env),
    ...candidateCargoDirectories(context.cwd),
  ]

  let configured: ConfiguredDefaultRegistry | undefined

  for (const directory of directories) {
    // Cargo reads only the extension-less file when both exist, so each
    // directory contributes one configuration file.
    const file = await resolveCargoConfigurationFile(directory, 'config')

    const name = await readRegistryDefault(context, file)

    if (name !== undefined) {
      configured = { name, file }
    }
  }

  return configured
}

/**
 * List the `.cargo` directories cargo searches for configuration, from
 * the filesystem root down to the working directory.
 *
 * @param cwd The working directory whose ancestors are searched
 * @returns The candidate directories, shallower ones first
 */
function candidateCargoDirectories(cwd: string): string[] {
  const ancestors: string[] = []

  for (
    let directory = path.resolve(cwd);
    ;
    directory = path.dirname(directory)
  ) {
    ancestors.push(directory)

    const parent = path.dirname(directory)

    if (parent === directory) {
      break
    }
  }

  return ancestors.reverse().map((directory) => path.join(directory, '.cargo'))
}

/**
 * Read the `[registry]` default entry of a cargo configuration file.
 *
 * @param context Release context containing the logger
 * @param file The candidate configuration file
 * @returns The trimmed default registry name, or undefined when the
 * file carries none
 */
async function readRegistryDefault(
  context: Pick<ReleaseContext, 'logger'>,
  file: string
): Promise<string | undefined> {
  const data = await readCargoConfigurationFile(context, file)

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
 * @returns Nothing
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
