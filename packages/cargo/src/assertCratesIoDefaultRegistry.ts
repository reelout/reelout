// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import path from 'node:path'
import { readCargoConfigurationFile } from './readCargoConfigurationFile'
import { resolveCargoHome } from './resolveCargoHome'

/**
 * Assert that cargo's default registry resolves to crates.io.
 *
 * `cargo publish` without `--registry` or `--index` publishes to the
 * default registry — the `CARGO_REGISTRY_DEFAULT` environment variable
 * or the `[registry]` default entry of `$CARGO_HOME/config.toml`,
 * falling back to crates.io — while the whole release pipeline probes
 * and exchanges tokens against crates.io. A default registry other
 * than crates.io fails the release before anything is published,
 * because passing `--registry crates-io` would break cargo releases
 * older than 1.66 and `--index` would require the registry token on
 * the command line. Only `config.toml` is read; cargo's legacy
 * `config` file without an extension is not. A configuration file
 * that is missing, unreadable, or unparseable is treated as carrying
 * no default registry.
 *
 * @param context Release context containing environment variables and logger
 * @returns A promise that resolves when the default registry is crates.io
 * @throws If the default registry is set to a registry other than
 * crates.io
 */
export async function assertCratesIoDefaultRegistry(
  context: Pick<ReleaseContext, 'env' | 'logger'>
): Promise<void> {
  const envDefault = context.env.CARGO_REGISTRY_DEFAULT?.trim()

  if (envDefault) {
    assertCratesIo(envDefault, 'Unset CARGO_REGISTRY_DEFAULT')

    return
  }

  const data = await readCargoConfigurationFile(
    context,
    path.join(resolveCargoHome(context.env), 'config.toml')
  )

  const registry = data?.registry

  const configDefault =
    typeof registry === 'object' && registry !== null
      ? (registry as { default?: unknown }).default
      : undefined

  if (typeof configDefault === 'string' && configDefault.trim()) {
    assertCratesIo(
      configDefault.trim(),
      'Remove the [registry] default entry from the cargo configuration'
    )
  }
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
