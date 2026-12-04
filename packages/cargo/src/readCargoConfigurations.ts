// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import path from 'node:path'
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
 * ones. A directory that appears both as the cargo home and on the
 * ancestor chain — the default `~/.cargo` of a working directory
 * under the home — is discovered once, in its home place; cargo
 * itself probes such a directory at its ancestor-chain position
 * instead, its directory de-duplication skipping the final home
 * walk, so the home configuration outranks shallower ancestor
 * configurations in cargo while it ranks lowest here. The two orders
 * differ only when a shallower ancestor `.cargo` directory defines
 * the same key. Each
 * directory contributes one configuration file, and a file that is
 * missing, unreadable, or unparseable yields undefined data while
 * keeping its place in the discovery order.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns The configuration files in discovery order, home first
 */
export async function readCargoConfigurations(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<CargoConfiguration[]> {
  const configurations: CargoConfiguration[] = []

  const discoveredDirectories = new Set<string>()

  for (const directory of [
    resolveCargoHome(context.env, context.cwd),
    ...candidateCargoDirectories(context.cwd),
  ]) {
    const resolvedDirectory = path.resolve(directory)

    if (discoveredDirectories.has(resolvedDirectory)) {
      continue
    }

    discoveredDirectories.add(resolvedDirectory)

    const file = await resolveCargoConfigurationFile(directory, 'config')

    configurations.push({
      file,
      data: await readCargoConfigurationFile(context, file),
    })
  }

  return configurations
}
