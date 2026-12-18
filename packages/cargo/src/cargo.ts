// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  filterPackages,
  sortPackages,
  type Package,
  type ReleasePlan,
  type ReleasePlugin,
} from '@reelout/core'
import { colors } from 'consola/utils'
import { version } from '../package.json'
import { assertCratesIoDefaultRegistry } from './assertCratesIoDefaultRegistry'
import { assertCratesIoRateLimits } from './assertCratesIoRateLimits'
import { assertExistingCrates } from './assertExistingCrates'
import { assertNoCratesIoSourceReplacement } from './assertNoCratesIoSourceReplacement'
import { bumpCargoManifests } from './bumpCargoManifests'
import {
  hasCargoCredentialProvider,
  isCargoTokenProviderTriedFirst,
  usesCargoTokenProvider,
} from './hasCargoCredentialProvider'
import { hasCargoCommand } from './hasCargoCommand'
import { hasCargoManifest } from './hasCargoManifest'
import { isAlreadyPublishedRejection } from './isAlreadyPublishedRejection'
import { isCompleteReleasePlan } from './isCompleteReleasePlan'
import { isCredentialRejection } from './isCredentialRejection'
import { loadCargoPackages } from './loadCargoPackages'
import { PLUGIN_NAME } from './PLUGIN_NAME'
import { probeCrateReleasePlan } from './probeCrateReleasePlan'
import { publishCrate } from './publishCrate'
import { recoverFromAlreadyPublishedRejection } from './recoverFromAlreadyPublishedRejection'
import { refreshCargoLock } from './refreshCargoLock'
import { resolveCargoToken } from './resolveCargoToken'
import { resolveGitRepositoryFromCargoManifest } from './resolveGitRepositoryFromCargoManifest'
import { resolveNetRetry } from './resolveNetRetry'
import { createSparseIndexClient } from './sparseIndex'
import { verifyCratesIoToken } from './verifyCratesIoToken'
import {
  createTrustedPublishingSession,
  hasPreIssuedIdentityToken,
  hasTrustedPublishingAuth,
  type TrustedPublishingSession,
} from './verifyTrustedPublishing'

/**
 * Remedy for missing crates.io registry credentials, shared by the
 * strict-mode failure and the non-strict skip warning.
 *
 * Recommends the current credential configuration — cargo no longer
 * wants the registry token in a plain configuration file — and the
 * credential providers cargo can authenticate with on its own.
 */
const CARGO_TOKEN_REMEDY =
  "Set the CARGO_REGISTRY_TOKEN environment variable, store the token in cargo's credentials file (CARGO_HOME/credentials.toml, written by cargo login, or its extension-less variant; CARGO_HOME defaults to ~/.cargo), or configure a cargo credential provider — the registry.credential-provider entry or registry.global-credential-providers of a cargo configuration file, or the CARGO_REGISTRY_CREDENTIAL_PROVIDER or CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS environment variables — so cargo authenticates itself."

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
 *   are missing. A resolved registry token wins — warning when cargo's
 *   credential-provider configuration will ignore it; without one, a
 *   detected cargo credential provider lets cargo authenticate itself
 *   with no token injected; otherwise a pre-issued `CARGO_ID_TOKEN` or
 *   `CRATES_IO_ID_TOKEN`, or a GitHub Actions OIDC token pair, falls back
 *   to OIDC trusted publishing. A blank token — defined but empty in the
 *   environment, the credentials file, or a configuration file — is a
 *   credential configuration error when cargo tries its `cargo:token`
 *   provider first, because cargo may return the blank value and stop
 *   its provider chain there; the failure or skip names the blank
 *   source. A specific provider other than `cargo:token` makes cargo
 *   ignore the token entirely, and trusted publishing replaces it with
 *   the exchanged `CARGO_REGISTRY_TOKEN`, so both continue. Repositories
 *   without a root `Cargo.toml` leave the plugin inactive.
 * - `discover`: Discovers the crates of the Cargo workspace, filters them
 *   against the `filter` patterns, and loads crate metadata into context.
 * - `verify`: Skips when the plugin is inactive, the configure stage
 *   skipped the publish phase — no registry authentication was found
 *   or the `cargo` command is missing — or no plan is publishable.
 *   Asserts, before any manifest is written, that cargo's default
 *   registry is crates.io and the crates.io source is not replaced —
 *   ReelOut publishes crates to crates.io only — failing fast with no
 *   release state left behind, and verifies the resolved registry
 *   token against the registry's `me` endpoint when cargo's
 *   credential-provider configuration uses it: cargo never validates
 *   a static token before publishing, so a token crates.io rejects as
 *   malformed or unknown fails the release here, naming the source it
 *   was resolved from.
 * - `write`: Skips manifest updates when the plugin is inactive. Bumps
 *   crate versions and internal dependency ranges in `Cargo.toml`
 *   files (skipped in dry-run) and refreshes `Cargo.lock` with
 *   `cargo update --workspace` when a manifest changed.
 * - `publish`: Checks each planned crate against the sparse index
 *   (skipping identical content, failing on different or unverifiable
 *   content, and failing before anything is published when the index
 *   cannot be read), then asserts token- and provider-authenticated
 *   releases against the crates.io per-user rate limits, warning when
 *   a non-strict release may exceed one and failing a strict release
 *   before anything is published (trusted-publishing releases skip
 *   those buckets, which carry no user id), then publishes the
 *   remaining crates with
 *   `cargo publish`, where the registry validates the credentials and
 *   recovers when an identical version was published concurrently,
 *   and a publish that fails with crates still pending fails naming
 *   the crates left unpublished, because re-running the release
 *   safely skips the crates the registry already holds.
 *   Credential-provider releases publish through cargo's own
 *   authentication, with no token injected. For trusted-publishing
 *   releases, once a probe leaves a crate to publish, first asserts
 *   that every pending crate already exists — trusted-publishing
 *   tokens cannot create new crates — then exchanges the OIDC identity
 *   token for a short-lived crates.io publish token, re-exchanging a
 *   fresh token whenever the current one ages out and retrying the
 *   crate once, with a renewed token, when the registry refuses the
 *   token mid-publish, and injects it into `cargo publish`; releases
 *   whose probes skip every crate never exchange a token. Dry runs
 *   perform the same probe and token exchange — the
 *   exchange runs even when every probe skips, verifying trusted
 *   publishing end to end — warning when the exchange consumed a
 *   single-use pre-issued identity token, but discarding the exchanged
 *   token, so nothing is uploaded. Skips entirely when the configure
 *   stage skipped the publish phase.
 *
 * @param options Configuration options for Cargo workspace discovery and
 * publishing behavior.
 * @returns A release plugin configured for Cargo workspace management and
 * crate publication.
 */
const cargo = (options: PluginOptions = {}): ReleasePlugin => {
  let publishSkipped = false

  let registryToken: string | undefined

  let registryTokenSource: string | undefined

  let usesCredentialProvider = false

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

      const tokenResolution = await resolveCargoToken(context)

      // cargo:token participates in cargo's provider chain whenever the
      // selection includes it — which is also the built-in default — and
      // returns any configured token, a blank one included, stopping the
      // chain there. A specific provider other than cargo:token, or a
      // global list without cargo:token, makes cargo ignore the token
      // entirely, so a blank token is harmless then.
      const tokenProviderSelected = await usesCargoTokenProvider(context)

      const blankTokenStopsProviderChain =
        tokenResolution.status === 'blank' &&
        tokenProviderSelected &&
        (await isCargoTokenProviderTriedFirst(context))

      if (tokenResolution.status === 'resolved') {
        registryToken = tokenResolution.token

        // Cargo ignores a token that its credential-provider selection
        // does not use — a specific provider other than `cargo:token`,
        // or a global provider list without `cargo:token` — warning
        // about the ignored token and authenticating through the
        // configured provider, so warn the same way.
        if (!tokenProviderSelected) {
          context.logger.warn(
            colors.yellow(
              'Cargo will ignore the resolved registry token: the credential-provider configuration does not include the cargo:token provider, and publishing will authenticate through the configured credential provider instead.'
            )
          )
        } else {
          // The token is verified in the verify stage, where the plans
          // show whether the release publishes crates at all: a release
          // that publishes none never uses the token, so it must not
          // fail on one.
          registryTokenSource = tokenResolution.source
        }
      } else if (blankTokenStopsProviderChain) {
        // A blank token cargo:token is tried first for is not a missing
        // token: cargo returns the blank value and stops its provider
        // chain, so a credential provider cannot authenticate the release
        // instead. Trusted publishing still can: the release injects its
        // exchanged token as CARGO_REGISTRY_TOKEN, which outranks the
        // blank source. Fail or skip the same way a missing token does
        // only when trusted publishing cannot authenticate the release.
        if (!hasTrustedPublishingAuth(context.env)) {
          if (context.strict) {
            throw new Error(
              `A crates.io registry token is required in strict mode, but the ${tokenResolution.source} carries a blank token, which cargo's cargo:token credential provider may use, stopping the provider chain there. Set the token's value, remove the blank entry, or configure a credential provider other than cargo:token, then retry the release. ${CARGO_TOKEN_REMEDY}`
            )
          }

          publishSkipped = true

          context.logger.warn(
            colors.yellow(
              `Crates will not be published: the ${tokenResolution.source} carries a blank token, which cargo's cargo:token credential provider may use, stopping the provider chain there. Set the token's value, remove the blank entry, or configure a credential provider other than cargo:token. ${CARGO_TOKEN_REMEDY}`
            )
          )
        }
      } else if (await hasCargoCredentialProvider(context)) {
        usesCredentialProvider = true

        if (tokenResolution.status === 'blank' && tokenProviderSelected) {
          context.logger.warn(
            colors.yellow(
              `The ${tokenResolution.source} carries a blank token, which cargo's cargo:token credential provider may use if the providers tried before it decline, stopping the provider chain there. The release continues with the configured provider.`
            )
          )
        }

        context.logger.info(
          'Cargo will authenticate with its configured credential provider: no registry token is injected.'
        )
      } else if (!hasTrustedPublishingAuth(context.env)) {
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

      for (const result of await loadCargoPackages(context.cwd, {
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
    verify: async (context, next) => {
      if (!active) {
        context.logger.debug(
          'Cargo verification was skipped: no Cargo workspace was found.'
        )

        return next(context)
      }

      if (publishSkipped) {
        context.logger.debug(
          'Cargo verification was skipped during configuration.'
        )

        return next(context)
      }

      const publishable = context.plans.filter((plan) =>
        isCompleteReleasePlan(plan)
      )

      if (publishable.length === 0) {
        return next(context)
      }

      // ReelOut publishes crates to crates.io only, so the default
      // registry and the crates.io source are asserted before any
      // manifest is written: a misconfigured registry fails the
      // release with no release state left behind.
      await assertCratesIoDefaultRegistry(context)

      await assertNoCratesIoSourceReplacement(context)

      // Cargo never validates a static registry token before
      // publishing — the first `cargo publish` reports a rejected
      // token only after the whole release reached the registry — so
      // the token is verified against the registry before any
      // manifest is written.
      if (registryToken !== undefined && registryTokenSource !== undefined) {
        await verifyCratesIoToken(context, registryToken, registryTokenSource)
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

      const index = createSparseIndexClient({
        signal: context.signal,
        retries: await resolveNetRetry(context),
        logger: context.logger,
      })

      const publishable = context.plans.filter((plan) =>
        isCompleteReleasePlan(plan)
      )

      const skipped = new Set<ReleasePlan>()

      let publishToken: string | undefined

      let session: TrustedPublishingSession | undefined

      if (publishable.length > 0) {
        if (context.dryRun) {
          context.logger.debug(
            '[DRY RUN] Crates will still be probed against the registry and packaged locally, but nothing will be uploaded.'
          )
        }

        for (const plan of publishable) {
          await probeCrateReleasePlan(context, plan, index, skipped)
        }

        const pending = publishable.filter((plan) => !skipped.has(plan))

        const trustedPublishing =
          !registryToken &&
          !usesCredentialProvider &&
          (pending.length > 0 || context.dryRun)

        if (trustedPublishing) {
          await assertExistingCrates(pending, index)
        }

        // crates.io's per-user publish buckets are skipped for
        // trusted-publishing auth, which has no user id, so the
        // heuristic only applies to token- and provider-authenticated
        // releases.
        if (!trustedPublishing) {
          await assertCratesIoRateLimits(context, pending, index)
        }

        // Exchange the trusted-publishing token only once a probe left a
        // crate to publish: crates.io accepts each OIDC identity token
        // once, so probes that skip every crate must not burn one. Dry
        // runs keep the exchange — verifying trusted publishing end to
        // end is their purpose.
        if (trustedPublishing) {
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
      }

      const queue = context.plans.filter(
        (plan) => plan.package.provider === PLUGIN_NAME && !skipped.has(plan)
      )

      // Private, unnamed, or unversioned plans never reach a publish —
      // publishCrate skips them — so the partway-failure wrapper below
      // counts and names only the complete plans, the ones a re-run can
      // still publish.
      const publishQueue = queue.filter((plan) => isCompleteReleasePlan(plan))

      for (const plan of queue) {
        // A trusted-publishing token can expire mid-release. Retry a
        // credential rejection once — renewing the token first — before
        // giving up; a second rejection fails the release.
        let retriedCredentials = false

        for (;;) {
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

            break
          } catch (error) {
            if (
              isCompleteReleasePlan(plan) &&
              isAlreadyPublishedRejection(error)
            ) {
              // A failed recovery rethrows the original rejection without
              // the partway-failure wrapper below: the conflicting
              // registry version re-fails a re-run's probe, so a message
              // claiming a re-run is safe would mislead.
              await recoverFromAlreadyPublishedRejection(
                context,
                plan,
                index,
                error
              )

              break
            }

            if (
              !retriedCredentials &&
              !context.dryRun &&
              session !== undefined &&
              isCredentialRejection(error)
            ) {
              retriedCredentials = true

              context.logger.warn(
                colors.yellow(
                  `The registry rejected the trusted-publishing token while publishing "${plan.package.name}": exchanging a fresh token and retrying the publish.`
                )
              )

              publishToken = await session.renew()

              continue
            }

            // More crates remain unpublished after this failure: name
            // them so the operator knows re-running the release is
            // safe — published crates are detected and skipped. Only
            // a complete plan fails a publish — publishCrate skips the
            // rest without a fallible step — so the failed plan sits in
            // the complete-plan queue and the plans behind it are the
            // crates a re-run can still publish.
            const unpublished = publishQueue.slice(
              publishQueue.findIndex((queued) => queued === plan) + 1
            )

            if (unpublished.length > 0) {
              throw new Error(
                `Crates "${[plan, ...unpublished]
                  .map((queued) => queued.package.name)
                  .join(
                    '", "'
                  )}" were not published because the publish of "${plan.package.name}" failed. Re-running the release is safe: published crates are detected and skipped.`,
                { cause: error }
              )
            }

            throw error
          }
        }
      }

      return next(context)
    },
  }
}

export default cargo
