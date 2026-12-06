// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import {
  appendCapturedDiagnostics,
  captureCommandOutput,
  execCommand,
  isQuietEnvironment,
} from '@reelout/core'
import { colors } from 'consola/utils'
import semver from 'semver'
import {
  inspectPackageManager,
  type PackageManagerInfo,
} from './inspectPackageManager'
import { packageDirectory } from './packageDirectory'
import { prepareAuth } from './prepareAuth'
import { resolveActiveCliVersion } from './resolveActiveCliVersion'
import type { PackageManager } from './resolvePackageManager'
import type { PublishAccess } from './types'

export interface PublishPackageOptions {
  dryRun?: boolean | undefined
  tag?: string | undefined
  access?: PublishAccess | null | undefined
  provenance?: boolean | undefined
  stage?: boolean | undefined
}

/**
 * Warnings about unsupported Yarn Classic capabilities, deduplicated per
 * release so multi-package releases warn once instead of once per package.
 */
const yarnClassicWarnings = new WeakMap<ReleaseContext, Set<string>>()

/**
 * Warn about an unsupported Yarn Classic capability, once per release.
 *
 * Records the message per release context and skips repeats, so releases
 * that publish many packages with Yarn Classic report each unsupported
 * capability a single time.
 *
 * @param context Release context scoping the warning
 * @param message Warning message to log once
 */
function warnYarnClassicUnsupported(
  context: ReleaseContext,
  message: string
): void {
  let warnings = yarnClassicWarnings.get(context)

  if (warnings === undefined) {
    warnings = new Set()
    yarnClassicWarnings.set(context, warnings)
  }

  if (warnings.has(message)) return

  warnings.add(message)

  context.logger.warn(colors.yellow(message))
}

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
 * released with npm 12.0.0, and 12.1.0 adds the staged-publishing
 * refinements of https://github.com/npm/cli/pull/9898 and
 * https://github.com/npm/cli/pull/9948.
 */
const MINIMUM_STAGE_CLI_VERSIONS: Readonly<Record<PackageManager, string>> = {
  npm: '12.1.0',
  pnpm: '11.3.0',
  yarn: '4.16.0',
}

/**
 * The first pnpm release that filters `--no-git-checks` from the flags
 * forwarded to the npm publish delegate.
 *
 * pnpm releases before it forward the flag to the delegate, which
 * hard-fails their publish on npm 12 with EUNKNOWNCONFIG, so they
 * receive the `npm_config_git_checks=false` environment fallback
 * instead, which those releases ingest without forwarding. This
 * release and newer receive the flag: this release filters it before
 * delegating, and pnpm 11 and newer consume it natively.
 *
 * The boundary is verified against the published bundles: pnpm 10.19.0
 * added the `removePnpmSpecificOptions` helper that strips the flag
 * from the delegated publish arguments, a helper pnpm 10.18.0 lacks.
 */
const PNPM_GIT_CHECKS_DELEGATE_FILTER_VERSION = '10.19.0'

/**
 * Fail fast when the active package manager CLI is too old to run the
 * staged publish command, so an unsupported staged publish is never
 * attempted.
 *
 * Resolves the CLI version through the cached `resolveActiveCliVersion`
 * lookup.
 *
 * @param context Release context used to resolve the CLI version
 * @param packageManager Information about the active package manager
 * @throws If the resolved CLI version is unknown or predates staged
 * publishing support
 */
async function assertStageCapablePackageManager(
  context: ReleaseContext,
  packageManager: PackageManagerInfo
): Promise<void> {
  const minimumVersion = MINIMUM_STAGE_CLI_VERSIONS[packageManager.name]

  const version = await resolveActiveCliVersion(context, packageManager)

  if (version === undefined || semver.lt(version, minimumVersion)) {
    throw new Error(
      `Staged publishing requires ${packageManager.name} >= ${minimumVersion}, but "${version ?? 'an unknown version'}" was found. Upgrade ${packageManager.name} to ${minimumVersion} or newer, or disable staged publishing, then retry the release.`
    )
  }
}

/**
 * Publish a package to a registry using the active package manager.
 *
 * Prepares registry authentication and constructs package manager CLI flags to
 * execute the release publish operation. Skips execution if the package is
 * private, unversioned, or missing a package name. Fails when staged
 * publishing is requested while Yarn Classic is active, which has no staging
 * support, and when staged publishing is requested while the active CLI
 * predates staged publishing support. For pnpm releases older than
 * 10.19.0, the `--no-git-checks` flag is replaced with the
 * `npm_config_git_checks` environment fallback; an unknown pnpm version
 * conservatively receives the flag. Yarn Classic releases skip dry-run
 * publishes and drop the provenance flag, warning once per release about
 * each unsupported capability. A disabled provenance passes
 * `--no-provenance` on npm and pnpm publishes, which also suppresses the
 * provenance npm 11.5.0 and newer and pnpm 11 and newer enable on their
 * own for OIDC trusted-publishing publishes. pnpm releases before 11
 * forward the flag to their npm publish delegate, where it suppresses
 * the same provenance, pnpm 12.0.0 through 12.10.x ignore the flag
 * upstream (fixed in 12.11.0), and Yarn never enables provenance on its
 * own and receives no flag.
 *
 * @param context Release context containing environment, streams, and directory
 * @param plan Release plan describing the target package and release version
 * @param options Publishing flags including dry-run status, tags, and provenance
 * @returns The captured publish output, or undefined when the publish
 * was skipped
 * @throws If staged publishing is requested while Yarn Classic is active or
 * the active CLI predates staged publishing support
 */
export async function publishPackage(
  context: ReleaseContext,
  plan: ReleasePlan,
  options: PublishPackageOptions = {}
): Promise<string | undefined> {
  if (plan.package.private || !plan.package.name || !plan.release?.version) {
    return
  }

  const packageManager = await inspectPackageManager(
    context.cwd,
    {
      env: context.env,
    },
    context.logger
  )

  const { isNpm, isPnpm, isYarnClassic, isYarnBerry } = packageManager

  const commandArgs: string[] = []

  await using env = await prepareAuth(context, plan.package, packageManager)

  switch (true) {
    case isNpm:
    case isPnpm:
      if (options.stage) commandArgs.push('stage', 'publish')
      else commandArgs.push('publish')
      break
    case isYarnClassic:
      if (options.stage) {
        throw new Error('Staged publishing is not supported by Yarn Classic.')
      }

      commandArgs.push('publish')
      break
    case isYarnBerry:
      if (options.stage) commandArgs.push('npm', 'publish', '--staged')
      else commandArgs.push('npm', 'publish')
      break
  }

  if (options.stage) {
    await assertStageCapablePackageManager(context, packageManager)
  }

  if (options.dryRun && isYarnClassic) {
    warnYarnClassicUnsupported(
      context,
      'Yarn Classic does not support dry-run publishing: the publish was skipped.'
    )

    return
  }

  if (options.dryRun) commandArgs.push('--dry-run')

  if (options.tag) commandArgs.push('--tag', options.tag)

  if (options.access) commandArgs.push('--access', options.access)

  if (options.provenance) {
    if (isYarnClassic) {
      warnYarnClassicUnsupported(
        context,
        'Yarn Classic does not support provenance: packages are published without provenance attestations.'
      )
    } else {
      commandArgs.push('--provenance')
    }
  } else if (options.provenance === false && (isNpm || isPnpm)) {
    commandArgs.push('--no-provenance')
  }

  const pnpmVersion = isPnpm
    ? await resolveActiveCliVersion(context, packageManager)
    : undefined

  // An unknown pnpm version conservatively receives the flag: a release
  // too old for it fails explicitly with EUNKNOWNCONFIG instead of
  // silently running the git checks the flag exists to skip.
  const pnpmLegacyGitChecks =
    pnpmVersion !== undefined &&
    semver.lt(pnpmVersion, PNPM_GIT_CHECKS_DELEGATE_FILTER_VERSION)

  if (isPnpm && !pnpmLegacyGitChecks) commandArgs.push('--no-git-checks')

  // Package manager output is extremely verbose and the package managers
  // disagree on where it goes: npm writes its whole notice block to stderr
  // while pnpm keeps everything on stdout. Every run captures the output
  // at the call site through tail-bounded wrappers: failures attach the
  // captured output to the error (stderr first), keeping the
  // publish-rejection classifiers working in every mode, and the resolved
  // value carries the publish output. Quiet runs (CI, pipes, and other
  // non-interactive shells without --debug) keep the capture to
  // themselves, so a successful publish prints nothing; loud runs pipe
  // the captured output live into the terminal or the CI job log.
  const quiet = isQuietEnvironment(context)

  const capture = captureCommandOutput(context, { pipe: !quiet })

  try {
    await execCommand(packageManager.name, commandArgs, {
      cwd: packageDirectory(context, plan.package),
      env: pnpmLegacyGitChecks
        ? { ...context.env, ...env, npm_config_git_checks: 'false' }
        : { ...context.env, ...env },
      signal: context.signal,
      stdout: capture.stdout,
      stderr: capture.stderr,
    })
  } catch (cause) {
    throw appendCapturedDiagnostics(cause, capture)
  }

  return capture.readStdout()
}
