// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  filterPackages,
  formatError,
  sortPackages,
  type Package,
  type ReleasePlan,
  type ReleasePlugin,
} from '@reelout/core'
import { colors } from 'consola/utils'
import { version } from '../package.json'
import { assertCratesIoDefaultRegistry } from './assertCratesIoDefaultRegistry'
import { assertExistingCrates } from './assertExistingCrates'
import { bumpCargoManifests } from './bumpCargoManifests'
import { hasCargoCommand } from './hasCargoCommand'
import { hasCargoManifest } from './hasCargoManifest'
import { isCompleteReleasePlan } from './isCompleteReleasePlan'
import { isPublishOverRejection } from './isPublishOverRejection'
import { loadCargoPackages } from './loadCargoPackages'
import { PLUGIN_NAME } from './PLUGIN_NAME'
import { probeCrateReleasePlan } from './probeCrateReleasePlan'
import { publishCrate } from './publishCrate'
import { recoverFromCratePublishOverRejection } from './recoverFromCratePublishOverRejection'
import { refreshCargoLock } from './refreshCargoLock'
import { resolveCargoToken } from './resolveCargoToken'
import { resolveGitRepositoryFromCargoManifest } from './resolveGitRepositoryFromCargoManifest'
import { createSparseIndexClient } from './sparseIndex'
import { verifyPublishAccess } from './verifyPublishAccess'
import {
  createTrustedPublishingSession,
  hasPreIssuedIdentityToken,
  hasTrustedPublishingAuth,
  type TrustedPublishingSession,
} from './verifyTrustedPublishing'

/**
 * Remedy for a missing crates.io registry token, shared by the
 * strict-mode failure and the non-strict skip warning.
 *
 * The `~/.cargo` paths honor `CARGO_HOME`, mirroring the cargo home
 * the token lookup resolves.
 */
const CARGO_TOKEN_REMEDY =
  "Set the CARGO_REGISTRY_TOKEN environment variable, or store the token in ~/.cargo/credentials, ~/.cargo/credentials.toml, or the [registry] table of a cargo configuration file, such as ~/.cargo/config.toml or the project's .cargo/config.toml (the ~/.cargo paths honor CARGO_HOME)."

/**
 * Configuration options for the Cargo release plugin.
 */
export interface PluginOptions {
  /**
   * Pass `--allow-dirty` to `cargo publish` so working trees with
   * uncommitted changes can still be published.
   */
  allowDirty?: boolean | undefined

  /**
   * Pass `--no-verify` to `cargo publish` to skip the verification build
   * of the crate before it is published.
   */
  noVerify?: boolean | undefined
}

/**
 * Built-in plugin that discovers Cargo workspaces, updates crate
 * manifests, refreshes the lockfile, and publishes crates to crates.io.
 *
 * @remarks
 * **Lifecycle Stages:**
 * - `configure`: Resolves and attaches Git repository metadata from the
 *   root Cargo manifest, checks the `cargo` command, failing in strict
 *   mode or skipping the publish phase when credentials or the command
 *   are missing. Falls back to OIDC trusted publishing when no registry
 *   token exists but a pre-issued `CARGO_ID_TOKEN` or
 *   `CRATES_IO_ID_TOKEN`, or a GitHub Actions OIDC token pair, is
 *   configured. Repositories without a root `Cargo.toml` leave the
 *   plugin inactive.
 * - `discover`: Discovers the crates of the Cargo workspace, filters them
 *   against the `filter` patterns, and loads crate metadata into context.
 * - `write`: Skips manifest updates when the plugin is inactive. Bumps
 *   crate versions and internal dependency requirements in `Cargo.toml`
 *   files (skipped in dry-run) and refreshes `Cargo.lock` with
 *   `cargo update --workspace` when a manifest changed.
 * - `publish`: Checks each planned crate against the sparse index and
 *   warns when publish access cannot be verified (skipping identical
 *   content and failing on different or unverifiable content), then
 *   publishes the remaining crates with `cargo publish`, where the
 *   registry validates the credentials and recovers when an identical
 *   version was published concurrently. Fails fast when cargo's default
 *   registry is not crates.io. For trusted-publishing releases, first
 *   asserts that every planned crate already exists —
 *   trusted-publishing tokens cannot create new crates — then exchanges
 *   the OIDC identity token for a short-lived crates.io publish token,
 *   re-exchanging a fresh token whenever the current one ages out, and
 *   injects it into `cargo publish`, skipping the registry checks
 *   because trusted-publishing tokens carry no user. Dry runs perform
 *   the same probe and token exchange — warning when the exchange
 *   consumed a single-use pre-issued identity token — but discard the
 *   exchanged token, so nothing is uploaded.
 *   Skips entirely when configure-stage verification found no registry
 *   authentication.
 *
 * @param options Configuration options for Cargo workspace discovery and
 * publishing behavior.
 * @returns A release plugin configured for Cargo workspace management and
 * crate publication.
 */
const cargo = (options: PluginOptions = {}): ReleasePlugin => {
  let publishSkipped = false

  let registryToken: string | undefined

  let active = false

  return {
    name: PLUGIN_NAME,
    version,
    configure: async (context, next) => {
      if (!(await hasCargoManifest(context.cwd))) {
        context.logger.debug(
          `Cargo workspace could not be found at "${context.cwd}".`
        )

        return next(context)
      }

      active = true

      const repo = await resolveGitRepositoryFromCargoManifest(
        context.cwd,
        context
      )

      context.repository = repo ?? context.repository

      const token = await resolveCargoToken(context)

      const trustedPublishing = !token && hasTrustedPublishingAuth(context.env)

      if (token) {
        registryToken = token
      } else if (!trustedPublishing) {
        if (context.strict) {
          throw new Error(
            `A crates.io registry token is required in strict mode. ${CARGO_TOKEN_REMEDY}`
          )
        }

        publishSkipped = true

        context.logger.warn(
          colors.yellow(
            `Crates will not be published: a crates.io registry token is required. ${CARGO_TOKEN_REMEDY}`
          )
        )
      }

      if (!(await hasCargoCommand(context))) {
        if (context.strict) {
          throw new Error(
            'The cargo command is required for Cargo releases in strict mode.'
          )
        }

        publishSkipped = true

        context.logger.warn(
          colors.yellow(
            'Crates will not be published: the cargo command is not available.'
          )
        )
      }

      return next(context)
    },
    discover: async (context, next) => {
      if (!active) {
        return next(context)
      }

      const packages: Package[] = []

      for (const result of await loadCargoPackages(context.cwd)) {
        if (result.status === 'fulfilled') {
          packages.push({
            ...result.value,
            provider: PLUGIN_NAME,
          })
        } else {
          context.logger.warn(
            colors.yellow(
              `Package could not be loaded: ${formatError(result.reason)}`
            )
          )
        }
      }

      context.packages = sortPackages(
        filterPackages(context.packages.concat(packages), context.filter)
      )

      return next(context)
    },
    write: async (context, next) => {
      if (!active) {
        return next(context)
      }

      if (context.dryRun) {
        context.logger.debug('[DRY RUN] Cargo manifests will not be updated.')
      } else {
        const changed = await bumpCargoManifests(
          context.cwd,
          context.plans.filter((plan) => plan.package.provider === PLUGIN_NAME)
        )

        if (changed) {
          await refreshCargoLock(context)
        }
      }

      return next(context)
    },
    publish: async (context, next) => {
      if (!active) {
        context.logger.debug(
          'Cargo publishing was skipped: no Cargo workspace was found.'
        )

        return next(context)
      }

      if (publishSkipped) {
        context.logger.debug(
          'Cargo publishing was skipped during configuration.'
        )

        return next(context)
      }

      const index = createSparseIndexClient({ signal: context.signal })

      const publishable = context.plans.filter(isCompleteReleasePlan)

      const skipped = new Set<ReleasePlan>()

      let publishToken: string | undefined

      let session: TrustedPublishingSession | undefined

      if (publishable.length > 0) {
        if (context.dryRun) {
          context.logger.debug(
            '[DRY RUN] Crates will still be probed against the registry and packaged locally, but nothing will be uploaded.'
          )
        }

        await assertCratesIoDefaultRegistry(context)

        if (registryToken) {
          await verifyPublishAccess(context, publishable, index)
        } else {
          await assertExistingCrates(publishable, index)

          session = createTrustedPublishingSession(context)

          publishToken = await session.token()

          if (context.dryRun && hasPreIssuedIdentityToken(context.env)) {
            context.logger.warn(
              colors.yellow(
                '[DRY RUN] The pre-issued identity token was consumed by the verification exchange: crates.io accepts each identity token once, so the real release needs a fresh identity token or a CARGO_REGISTRY_TOKEN.'
              )
            )
          }
        }

        for (const plan of publishable) {
          await probeCrateReleasePlan(context, plan, index, skipped)
        }
      }

      for (const plan of context.plans) {
        if (plan.package.provider !== PLUGIN_NAME || skipped.has(plan)) {
          continue
        }

        try {
          if (session && !context.dryRun && isCompleteReleasePlan(plan)) {
            publishToken = await session.token()
          }

          await publishCrate(context, plan, {
            dryRun: context.dryRun,
            allowDirty: options.allowDirty,
            noVerify: options.noVerify,
            registryToken: context.dryRun ? undefined : publishToken,
          })
        } catch (error) {
          if (!isCompleteReleasePlan(plan) || !isPublishOverRejection(error)) {
            throw error
          }

          await recoverFromCratePublishOverRejection(
            context,
            plan,
            index,
            error
          )
        }
      }

      return next(context)
    },
  }
}

export default cargo
