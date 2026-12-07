// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execGit } from '#util'

/**
 * Delete a local git tag in the repository at `cwd`.
 *
 * @param cwd Repository working directory
 * @param tag Tag name to delete
 * @returns Promise that resolves when the tag is deleted
 * @throws If git fails to delete the tag, for example when the tag does not exist
 */
export async function deleteGitTag(cwd: string, tag: string): Promise<void> {
  await execGit(cwd, ['tag', '-d', tag])
}
