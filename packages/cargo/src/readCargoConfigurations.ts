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
 * configuration of every `.cargo` directory between the filesystem
 * root and the working directory, shallower directories before deeper
 * ones, with the home configuration (`$CARGO_HOME/config`, or
 * `$CARGO_HOME/config.toml` when the extension-less file does not
 * exist, cargo preferring the extension-less file when both exist;
 * `CARGO_HOME` defaults to `~/.cargo`) participating at its
 * position in that chain when the cargo home is one of the `.cargo`
 * directories the chain holds — the default `~/.cargo` of a working
 * directory under the home — and read first, lowest precedence,
 * otherwise, the way cargo probes the home configuration after the
 * ancestor chain.
 * Each directory contributes one configuration file, and a file that
 * is missing, unreadable, or unparseable yields undefined data while
 * keeping its place in the discovery order.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns The configuration files in discovery order, ascending
 * precedence
 */
export async function readCargoConfigurations(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<CargoConfiguration[]> {
  const configurations: CargoConfiguration[] = []

  const cargoHome = resolveCargoHome(context.env, context.cwd)

  const candidates = candidateCargoDirectories(context.cwd)

  const homeResolved = path.resolve(cargoHome)

  // The home configuration takes its ancestor-chain position when the
  // cargo home is one of the `.cargo` directories the chain holds, so
  // the chain alone discovers it once; otherwise it is read before
  // the chain, at cargo's lowest precedence.
  const directories = candidates.some(
    (directory) => path.resolve(directory) === homeResolved
  )
    ? candidates
    : [cargoHome, ...candidates]

  for (const directory of directories) {
    const file = await resolveCargoConfigurationFile(directory, 'config')

    configurations.push({
      file,
      data: await readCargoConfigurationFile(context, file),
    })
  }

  return configurations
}
