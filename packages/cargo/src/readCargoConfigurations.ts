// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { candidateCargoDirectories } from './candidateCargoDirectories'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import { resolveCargoHome } from './resolveCargoHome'

/** A cargo configuration file in discovery order, with its parsed data. */
export interface CargoConfiguration {
  file: string
  data: Record<string, unknown> | undefined
}

/**
 * Read the cargo configuration files in discovery order.
 *
 * Walks cargo's configuration discovery the way cargo merges it: the
 * home configuration (`$CARGO_HOME/config`, or
 * `$CARGO_HOME/config.toml` when the extension-less file does not
 * exist, cargo preferring the extension-less file when both exist;
 * `CARGO_HOME` defaults to `~/.cargo`) comes first, followed by the
 * configuration of every `.cargo` directory between the filesystem
 * root and the working directory, shallower directories before deeper
 * ones. Each directory contributes one configuration file, and a file
 * that is missing, unreadable, or unparseable yields undefined data
 * while keeping its place in the discovery order.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns The configuration files in discovery order, home first
 */
export async function readCargoConfigurations(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<CargoConfiguration[]> {
  const configurations: CargoConfiguration[] = []

  for (const directory of [
    resolveCargoHome(context.env),
    ...candidateCargoDirectories(context.cwd),
  ]) {
    const file = await resolveCargoConfigurationFile(directory, 'config')

    configurations.push({
      file,
      data: await readCargoConfigurationFile(context, file),
    })
  }

  return configurations
}
