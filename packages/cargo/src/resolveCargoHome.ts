// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Resolve the cargo home directory holding credentials and configuration.
 *
 * Uses `CARGO_HOME` when it is set to a non-empty value and otherwise
 * falls back to `.cargo` inside the home directory, preferring `HOME`
 * over the operating system's home directory.
 *
 * The resolution mirrors cargo's own: a relative `CARGO_HOME` is
 * resolved against the release's working directory, the base cargo
 * joins it to, and only the empty string counts as unset, so a
 * padded or whitespace-only value is used verbatim the way cargo
 * uses it.
 *
 * @param env Environment variables to inspect
 * @param cwd The working directory a relative `CARGO_HOME` resolves
 * against
 * @returns The cargo home directory
 */
export function resolveCargoHome(
  env: Readonly<NodeJS.ProcessEnv>,
  cwd: string
): string {
  const cargoHome = env.CARGO_HOME

  if (cargoHome !== undefined && cargoHome !== '') {
    return path.resolve(cwd, cargoHome)
  }

  return path.join(env.HOME ?? homedir(), '.cargo')
}
