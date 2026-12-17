// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { realpath } from 'node:fs/promises'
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
 * ones. The home configuration (`$CARGO_HOME/config`, or
 * `$CARGO_HOME/config.toml` when the extension-less file does not
 * exist, cargo preferring the extension-less file when both exist;
 * `CARGO_HOME` defaults to `~/.cargo`) takes its position in that
 * chain when the cargo home is one of the `.cargo` directories the
 * chain holds — the default `~/.cargo` of a working directory under
 * the home — so the chain alone discovers it once; otherwise it is
 * read before the chain, at cargo's lowest precedence.
 * Each directory contributes one configuration file, and a file that
 * is missing, unreadable, or unparseable yields undefined data while
 * keeping its place in the discovery order. Directories are
 * canonicalized the way cargo canonicalizes them, so a symlinked cargo
 * home is read once at its ancestor-chain position instead of twice.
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

  const cargoHome = await canonicalizeDirectory(
    resolveCargoHome(context.env, context.cwd)
  )

  const candidates = await Promise.all(
    candidateCargoDirectories(context.cwd).map(canonicalizeDirectory)
  )

  // The home configuration takes its ancestor-chain position when the
  // cargo home is one of the `.cargo` directories the chain holds, so
  // the chain alone discovers it once; otherwise it is read before
  // the chain, at cargo's lowest precedence. Deduplicate the canonical
  // directories so a symlinked home never contributes twice.
  const directories = deduplicateDirectories(
    candidates.includes(cargoHome) ? candidates : [cargoHome, ...candidates]
  )

  for (const directory of directories) {
    const file = await resolveCargoConfigurationFile(directory, 'config')

    configurations.push({
      file,
      data: await readCargoConfigurationFile(context, file),
    })
  }

  return configurations
}

/**
 * Resolve a directory to its canonical path, the way cargo canonicalizes
 * the directories it compares.
 *
 * A directory that cannot be resolved — one that does not exist, for
 * example — keeps its resolved path, so the discovery still lists it and
 * the read reports the missing file.
 *
 * @param directory The directory to canonicalize
 * @returns The canonical directory path
 */
async function canonicalizeDirectory(directory: string): Promise<string> {
  try {
    return await realpath(directory)
  } catch {
    return path.resolve(directory)
  }
}

/**
 * Deduplicate directory paths, keeping the first occurrence.
 *
 * @param directories The directory paths to deduplicate
 * @returns The deduplicated directory paths
 */
function deduplicateDirectories(directories: readonly string[]): string[] {
  const seen = new Set<string>()

  return directories.filter((directory) => {
    if (seen.has(directory)) {
      return false
    }

    seen.add(directory)

    return true
  })
}
