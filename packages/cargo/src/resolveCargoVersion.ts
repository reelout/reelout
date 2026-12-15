// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { execCommand } from '@reelout/core'
import semver from 'semver'

/** The context fields the version probe consumes, the signal optional. */
type CargoVersionProbeContext = Pick<ReleaseContext, 'cwd' | 'env'> &
  Partial<Pick<ReleaseContext, 'signal'>>

/** Cache of probed cargo versions, keyed by release context. */
const cargoVersions = new WeakMap<
  CargoVersionProbeContext,
  Promise<string | undefined>
>()

/**
 * Resolve the version of the installed `cargo` command.
 *
 * Probes `cargo --version` once per release context, caching the
 * result, so repeated resolution does not re-run the command. A
 * failed probe — a missing `cargo` command, an aborted release, or
 * output without a parsable semantic version — resolves undefined,
 * leaving callers on the behavior of an unversioned cargo.
 *
 * @param context Release context containing working directory and
 * environment variables, with the optional abort signal
 * @returns The resolved cargo version, or undefined when the probe
 * fails or the version cannot be parsed
 */
export async function resolveCargoVersion(
  context: CargoVersionProbeContext
): Promise<string | undefined> {
  let version = cargoVersions.get(context)

  if (version === undefined) {
    version = probeCargoVersion(context)
    cargoVersions.set(context, version)
  }

  return version
}

/**
 * Probe the version of the `cargo` command.
 *
 * @param context Release context containing working directory and
 * environment variables, with the optional abort signal
 * @returns The probed cargo version, or undefined when the probe
 * fails or the version cannot be parsed
 */
async function probeCargoVersion(
  context: CargoVersionProbeContext
): Promise<string | undefined> {
  try {
    return parseCargoVersion(
      await execCommand('cargo', ['--version'], {
        cwd: context.cwd,
        env: { ...context.env },
        signal: context.signal,
      })
    )
  } catch {
    return undefined
  }
}

/**
 * Parse the cargo version from the output of `cargo --version`.
 *
 * @param output The standard output of `cargo --version`
 * @returns The semantic version, or undefined when the output carries
 * no parsable version
 */
function parseCargoVersion(output: string): string | undefined {
  const match = /\bcargo\s+(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(output)

  return match === null ? undefined : semver.parse(match[1])?.version
}
