// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { PackageManager } from './resolvePackageManager'

/**
 * Minimum package manager CLI versions that support staged publishing.
 *
 * The Yarn minimum follows the staged `yarn npm publish --staged` fixes
 * released in 4.16.0: https://github.com/yarnpkg/berry/pull/7147
 * implements `yarn npm stage`, and
 * https://github.com/yarnpkg/berry/pull/7164 enables staged publishing.
 *
 * The pnpm minimum follows `pnpm stage publish`: pnpm 11.3.0 added the
 * `pnpm stage` command family with its `publish` subcommand
 * (https://github.com/pnpm/pnpm/releases/tag/v11.3.0).
 *
 * The npm minimum follows `npm stage publish`: the `npm stage` command
 * family that https://github.com/npm/cli/pull/9201 implemented was
 * released with npm 12.0.0 and reached the 11.x line through
 * https://github.com/npm/cli/pull/9379, the 11.15.0 backport.
 */
export const MINIMUM_STAGE_CLI_VERSIONS: Readonly<
  Record<PackageManager, string>
> = {
  npm: '11.15.0',
  pnpm: '11.3.0',
  yarn: '4.16.0',
}
