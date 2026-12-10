// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execGit, pushGitChanges, readGitShallowFile } from '@reelout/core'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import {
  cloneGitRepository,
  initializeGitRepository,
} from '../../../../../test/mock/git'

test('returns an empty string for repositories without a shallow file', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])

    expect(await readGitShallowFile(cwd)).toBe('')
  })
})

test('tracks the shallow graft boundary as the clone deepens and unshallows', async () => {
  await temporaryDirectoryTask(async (remote) => {
    let thirdSha: string
    let secondSha: string

    await temporaryDirectoryTask(async (origin) => {
      await initializeGitRepository(origin, remote)

      await execGit(origin, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(origin, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(origin, ['commit', '--allow-empty', '-m', 'Third commit'])

      thirdSha = (await execGit(origin, ['rev-parse', 'HEAD'])).trim()
      secondSha = (await execGit(origin, ['rev-parse', 'HEAD^'])).trim()

      await pushGitChanges(origin, 'main')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readGitShallowFile(cwd)).toBe(`${thirdSha}\n`)

      await execGit(cwd, ['fetch', '--deepen=1'])

      expect(await readGitShallowFile(cwd)).toBe(`${secondSha}\n`)

      await execGit(cwd, ['fetch', '--unshallow'])

      expect(await readGitShallowFile(cwd)).toBe('')
    })
  })
})

test('returns an empty string when the shallow file cannot be read', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])

    const shallowFilePath = path.resolve(
      cwd,
      (await execGit(cwd, ['rev-parse', '--git-path', 'shallow'])).trim()
    )

    await mkdir(shallowFilePath)

    expect(await readGitShallowFile(cwd)).toBe('')
  })
})

test('rejects when the given directory is not a git repository', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await expect(readGitShallowFile(cwd)).rejects.toThrow()
  })
})
