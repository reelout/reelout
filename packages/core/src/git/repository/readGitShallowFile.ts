// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execGit } from '#util'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * Read the raw contents of Git's shallow file for the repository at `cwd`.
 *
 * The shallow file lists the graft points whose parents are cut off in a
 * shallow clone. Its location is resolved via `git rev-parse --git-path
 * shallow`, which keeps the lookup correct for linked worktrees and
 * non-standard Git directory layouts. Repositories without a shallow file —
 * full clones, and clones whose history has been deepened past the root —
 * read as an empty string, as do repositories whose shallow file cannot be
 * read. A failing `git rev-parse` invocation — for example outside a
 * repository — rejects the returned promise.
 *
 * @param cwd Repository working directory
 * @returns The raw shallow file contents, or an empty string when the file is absent or unreadable
 */
export async function readGitShallowFile(cwd: string): Promise<string> {
  const shallowFilePath = path.resolve(
    cwd,
    (await execGit(cwd, ['rev-parse', '--git-path', 'shallow'])).trim()
  )

  return readFile(shallowFilePath, 'utf-8').catch(() => '')
}
