// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import path from 'node:path'

/**
 * List the `.cargo` directories cargo searches for configuration, from
 * the filesystem root down to the working directory.
 *
 * @param cwd The working directory whose ancestors are searched
 * @returns The candidate directories, shallower ones first
 */
export function candidateCargoDirectories(cwd: string): string[] {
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
