// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Resolve the cargo home directory holding credentials and configuration.
 *
 * Uses `CARGO_HOME` when it carries a non-blank value and otherwise
 * falls back to `.cargo` inside the home directory, preferring `HOME`
 * over the operating system's home directory.
 *
 * The resolved value is used verbatim, a deliberate simplification of
 * cargo's own resolution: cargo joins a relative `CARGO_HOME` to the
 * working directory of the command it runs, while a relative value
 * here resolves against the working directory of the ReelOut process,
 * and cargo ignores only the empty string, while whitespace-only
 * values count as unset here. Both differences surface only for
 * relative or whitespace-padded values, which a `CARGO_HOME`
 * configured for automation is not.
 *
 * @param env Environment variables to inspect
 * @returns The cargo home directory
 */
export function resolveCargoHome(env: Readonly<NodeJS.ProcessEnv>): string {
  const cargoHome = env.CARGO_HOME?.trim()

  if (cargoHome) {
    return cargoHome
  }

  return path.join(env.HOME ?? homedir(), '.cargo')
}
