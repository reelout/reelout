// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { candidateCargoDirectories } from '@reelout/cargo'
import path from 'node:path'
import { expect, test } from 'vitest'

test('lists the .cargo directories from the filesystem root down to the working directory', () => {
  const cwd = path.resolve('/workspace/project')

  const root = path.parse(cwd).root

  expect(candidateCargoDirectories(cwd)).toEqual([
    path.join(root, '.cargo'),
    path.join(root, 'workspace', '.cargo'),
    path.join(cwd, '.cargo'),
  ])
})

test('lists the root .cargo directory alone when the working directory is the filesystem root', () => {
  const root = path.parse(path.resolve('/')).root

  expect(candidateCargoDirectories(root)).toEqual([path.join(root, '.cargo')])
})

test('resolves a relative working directory before walking its ancestors', () => {
  const cwd = 'project'

  expect(candidateCargoDirectories(cwd)).toEqual(
    candidateCargoDirectories(path.resolve(cwd))
  )
})
