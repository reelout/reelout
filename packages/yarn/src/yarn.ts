// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  filterPackages,
  normalizeWorkspace,
  sortPackages,
  type Package,
  type ReleasePlan,
  type ReleasePlugin,
  type Workspace,
} from '@reelout/core'
import {
  bumpPackageDependencies,
  formatMissingAuthRemedies,
  describeYarnOidcVersionBlocker,
  hasPackageManifest,
  inspectVersionedPackageManager,
  isCompleteReleasePlan,
  loadPackages,
  probeReleasePlan,
  publishPlans,
  resolveGitRepositoryFromPackage,
  resolveProvenance,
  resolveWorkspaceMembers,
  verifyAuth,
  verifyRegistryPublishing,
  type PublishAccess,
  type PublishPackageOptions,
} from '@reelout/npm'
import { colors } from 'consola/utils'
import { version } from '../package.json'
import { PLUGIN_NAME } from './PLUGIN_NAME'

export interface PluginOptions {
  workspace?: Partial<Workspace>
  access?: PublishAccess | null | undefined
  provenance?: boolean | undefined
  stage?: boolean | undefined
}

/**
 * Built-in plugin that discovers Yarn workspace packages, updates package manifests, and publishes packages with Yarn Classic or Yarn Berry.
 *
 * @remarks
 * **Lifecycle Stages:**
 * - `configure`: Leaves the plugin inactive when the working directory holds
 *   no root `package.json` or the workspace is not managed by Yarn.
 *   Otherwise resolves and attaches Git repository metadata from root
 *   package configuration, then verifies registry authentication,
 *   failing with a version diagnosis in strict mode and warning
 *   otherwise when OIDC environment tokens exist but the Yarn release
 *   predates the trusted-publishing exchange, and failing in strict
 *   mode or skipping the publish phase when no credentials exist,
 *   appending the missing-authentication remedies for the detected
 *   configuration.
 * - `discover`: Skips discovery when the plugin is inactive. Discovers
 *   workspace member packages, filters them against the `filter` patterns,
 *   and loads package metadata into context.
 * - `write`: Skips manifest updates when the plugin is inactive. Bumps
 *   internal workspace dependency versions in `package.json` files (skipped
 *   in dry-run).
 * - `verify`: For OIDC-authenticated Yarn Berry releases — Yarn 4.10.3
 *   or newer on GitHub Actions, 4.11.0 or newer on GitLab CI, or 4.15.0
 *   or newer on CircleCI, targeting the public npm registry —
 *   verifies trusted publishing through the registry's token exchange
 *   before anything is written, failing when the registry rejects it.
 *   Verifies each publishable package's publish permission against its
 *   resolved registry, failing when access is definitively missing and
 *   warning when it cannot be confirmed. Runs before manifests are
 *   bumped or the release commit is created, so authentication and
 *   permission failures leave no release state behind.
 * - `publish`: Authenticates and probes each publishable package version
 *   before publishing, skipping versions the registry already holds with
 *   identical content (syncing their dist-tags) and failing on different
 *   or unverifiable content. Publishes non-private packages with Yarn,
 *   enabling provenance when the manifest repository is valid, matches the
 *   context repository, and is public; disabling it when the host reports
 *   the same repository as non-public. Falls back to staged publishing
 *   when the registry rejects a direct publish with a staged-publishing
 *   requirement and the `stage` option does not disable the fallback,
 *   summarizing the staged publications at the end. Skips entirely when
 *   no Yarn workspace was found, another package manager is active, or
 *   configure-stage verification found no registry authentication.
 *
 * @param options Configuration options for Yarn workspace discovery and publishing behavior.
 * @returns A release plugin configured for Yarn workspace management and package publication.
 */
const yarn = (options: PluginOptions = {}): ReleasePlugin => {
  let inactiveReason: string | undefined

  let publishSkipped = false

  return {
    name: PLUGIN_NAME,
    version,
    configure: async (context, next) => {
      if (!(await hasPackageManifest(context.cwd))) {
        context.logger.debug(
          `Yarn workspace could not be found at "${context.cwd}".`
        )

        return next(context)
      }

      const packageManager = await inspectVersionedPackageManager(context)

      if (!packageManager.isYarn) {
        inactiveReason = `"${packageManager.name}" is the active package manager.`

        context.logger.debug(`Yarn plugin is inactive: ${inactiveReason}`)

        return next(context)
      }

      const repo = await resolveGitRepositoryFromPackage(context.cwd)
      context.repository = repo ?? context.repository

      const authKind = await verifyAuth(context, packageManager)

      if (authKind === 'none') {
        const oidcVersionDiagnosis = describeYarnOidcVersionBlocker(
          packageManager,
          context.env
        )

        if (oidcVersionDiagnosis) {
          if (context.strict) {
            throw new Error(oidcVersionDiagnosis)
          }

          context.logger.warn(colors.yellow(oidcVersionDiagnosis))
        }

        const remedySuffix = formatMissingAuthRemedies(context, packageManager)

        // Yarn Berry reads registry credentials from ".yarnrc.yml" and
        // Yarn Classic from ".npmrc", so the message names the file the
        // active release family reads.
        const ambientCredentialFile = packageManager.isYarnBerry
          ? '(".yarnrc.yml")'
          : '(".npmrc")'

        if (context.strict) {
          throw new Error(
            `NPM_TOKEN or ambient registry credentials ${ambientCredentialFile} are required for Yarn authentication in strict mode.${remedySuffix}`
          )
        }

        publishSkipped = true

        context.logger.warn(
          colors.yellow(
            `Packages will not be published: NPM_TOKEN or ambient registry credentials ${ambientCredentialFile} are required for Yarn authentication.${remedySuffix}`
          )
        )
      }

      return next(context)
    },
    discover: async (context, next) => {
      if (inactiveReason || !(await hasPackageManifest(context.cwd))) {
        return next(context)
      }

      const packages: Package[] = []

      const workspace = normalizeWorkspace(context.cwd, options.workspace)

      workspace.members ??= await resolveWorkspaceMembers(context.cwd)

      for (const result of await loadPackages(context.cwd, workspace, {
        logger: context.logger,
      })) {
        if (result.status === 'fulfilled') {
          packages.push({
            ...result.value,
            provider: PLUGIN_NAME,
          })
        }
      }

      context.packages = sortPackages(
        filterPackages(context.packages.concat(packages), context.filter)
      )

      return next(context)
    },
    write: async (context, next) => {
      if (inactiveReason || !(await hasPackageManifest(context.cwd))) {
        return next(context)
      }

      if (context.dryRun) {
        context.logger.debug('[DRY RUN] Package files will not be updated.')
      } else {
        await bumpPackageDependencies(
          context.cwd,
          context.plans.filter((plan) => plan.package.provider === PLUGIN_NAME)
        )
      }

      return next(context)
    },
    verify: async (context, next) => {
      await verifyRegistryPublishing(context, {
        inactiveReason,
        publishSkipped,
        pluginName: PLUGIN_NAME,
        label: 'Yarn',
      })

      return next(context)
    },
    publish: async (context, next) => {
      if (inactiveReason) {
        context.logger.debug(`Yarn plugin is inactive: ${inactiveReason}`)

        return next(context)
      }

      if (!(await hasPackageManifest(context.cwd))) {
        context.logger.debug(
          'Yarn publishing was skipped: no Yarn workspace was found.'
        )

        return next(context)
      }

      if (publishSkipped) {
        context.logger.debug(
          'Yarn publishing was skipped: no registry authentication was found.'
        )

        return next(context)
      }

      const provenance = await resolveProvenance(context, options.provenance)

      const publishable = context.plans.filter((plan) =>
        isCompleteReleasePlan(plan, PLUGIN_NAME)
      )

      const packageManager =
        publishable.length > 0
          ? await inspectVersionedPackageManager(context)
          : undefined

      const skipped = new Set<ReleasePlan>()

      if (packageManager) {
        for (const plan of publishable) {
          await probeReleasePlan(context, plan, packageManager, skipped)
        }
      }

      const publishOptions: PublishPackageOptions = {
        dryRun: context.dryRun,
        tag: context.releaseChannel,
        access: options.access,
        provenance,
        stage: options.stage,
      }

      const staged = await publishPlans(
        context,
        PLUGIN_NAME,
        packageManager,
        publishOptions,
        skipped
      )

      if (packageManager !== undefined && staged.length > 0) {
        const targets = staged
          .map((plan) => `"${plan.package.name}@${plan.release.version}"`)
          .join(', ')

        context.logger.warn(
          colors.yellow(
            `Packages were staged instead of published: ${targets}. Review the staged publications with "yarn npm stage list" and finish the release with "yarn npm stage approve <stage-id>".`
          )
        )
      }

      return next(context)
    },
  }
}

export default yarn
