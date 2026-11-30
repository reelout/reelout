// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Resolve the cargo home directory holding credentials and configuration.
 *
 * Uses `CARGO_HOME` when it carries a non-blank value — empty and
 * whitespace-only values count as unset, mirroring how cargo filters
 * empty environment values — and otherwise falls back to `.cargo`
 * inside the home directory, preferring `HOME` over the operating
 * system's home directory.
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
