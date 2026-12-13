// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { readCargoConfigurations } from './readCargoConfigurations'

/** Default additional attempts per network request, cargo's net.retry. */
const DEFAULT_NET_RETRY = 3

/** Largest retry count cargo parses: it reads net.retry into a u32. */
const MAX_NET_RETRY = 4_294_967_295

/**
 * Resolve the number of additional attempts per network request,
 * mirroring cargo's `net.retry` lookup.
 *
 * The `CARGO_NET_RETRY` environment variable wins — accepted as a
 * whole, non-negative number within cargo's `u32` range, spelled with
 * digits and an optional leading plus sign, the way cargo parses it;
 * surrounding whitespace or embedded text invalidates the value.
 * Without the environment variable, the deepest Cargo configuration
 * file carrying a valid `net.retry` entry — a whole, non-negative
 * number within cargo's `u32` range — wins, following cargo's
 * configuration discovery. Without either, cargo's default of 3
 * applies.
 *
 * An invalid value parts ways with cargo here: cargo fails the
 * release at its configuration read, refusing a value it cannot
 * parse, where this resolution counts the invalid value as unset and
 * falls back to the next source. An integral-valued TOML float such
 * as `3.0` diverges in the opposite direction: the TOML parse erases
 * its distinction from a whole number, so this resolution accepts
 * the integer value where cargo rejects the float at its
 * configuration read.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns The number of additional attempts per network request
 */
export async function resolveNetRetry(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<number> {
  const fromEnv = parseNetRetry(context.env.CARGO_NET_RETRY)

  if (fromEnv !== undefined) {
    return fromEnv
  }

  let retry: number | undefined

  for (const { data } of await readCargoConfigurations(context)) {
    const configured = readNetRetry(data)

    if (configured !== undefined) {
      retry = configured
    }
  }

  return retry ?? DEFAULT_NET_RETRY
}

/**
 * Parse a `CARGO_NET_RETRY` value the way cargo parses it: a whole,
 * non-negative number within cargo's `u32` range, spelled with digits
 * and an optional leading plus sign.
 *
 * @param value The raw environment variable value
 * @returns The parsed number, or undefined when the value is unset,
 * invalid, or beyond cargo's `u32` range
 */
function parseNetRetry(value: string | undefined): number | undefined {
  if (value === undefined || !/^\+?\d+$/.test(value)) {
    return undefined
  }

  const parsed = Number.parseInt(value, 10)

  return parsed <= MAX_NET_RETRY ? parsed : undefined
}

/**
 * Read the `[net]` retry entry of parsed cargo configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The number of additional attempts per network request, or
 * undefined when the data carries no valid entry
 */
function readNetRetry(
  data: Record<string, unknown> | undefined
): number | undefined {
  const net = data?.net

  const retry =
    typeof net === 'object' && net !== null
      ? (net as { retry?: unknown }).retry
      : undefined

  return typeof retry === 'number' &&
    Number.isInteger(retry) &&
    retry >= 0 &&
    retry <= MAX_NET_RETRY
    ? retry
    : undefined
}
