// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'

/**
 * The release context fields the cargo registry checks consume.
 *
 * The abort signal is optional: the checks only pass it to the cached
 * `cargo --version` probe, whose failure resolves undefined either
 * way, so a caller holding the pre-signal context subset keeps
 * type-checking.
 */
export type CargoRegistryContext = Pick<
  ReleaseContext,
  'cwd' | 'env' | 'logger'
> &
  Partial<Pick<ReleaseContext, 'signal'>>
